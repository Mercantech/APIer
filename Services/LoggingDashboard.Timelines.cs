using System.Globalization;
using System.Text.Json;
using OpgaverAPI.Telemetry;

namespace OpgaverAPI.Services;

public sealed partial class LoggingDashboard
{
    private static readonly Dictionary<string, int> EventIds =
        Enum.GetValues<TeachingEvent>().ToDictionary(e => e.Key(), e => (int)e, StringComparer.Ordinal);
    private static readonly HashSet<string> Outcomes = new(StringComparer.Ordinal)
    {
        "success", "redirect", "missing", "ambiguous", "invalid", "unauthenticated", "forbidden", "limited", "unavailable",
        "error", "cancelled", "client-error", "found", "valid", "complete", "pending", "rate-limited", "failed"
    };

    private sealed record StoredEvent(string Id, string Kind, string Service, TimelineEvent Event);

    internal async Task<TimelineList> TimelinesAsync(string? kind, string? example, int limit, CancellationToken ct)
    {
        var filter = kind switch
        {
            "http" => "event_key=\"http.finish\"",
            "job" => "event_key=\"job.finish\"",
            _ => "event_key=\"http.finish\" or event_key=\"job.finish\""
        };
        filter += example switch
        {
            "country" => " | route=\"/api/Countries/name/{commonName}\"",
            "vehicle" => " | route=\"/api/v1/motorregister/lookup\"",
            _ => ""
        };
        var rows = await EventsAsync(filter, limit, "backward", ct);
        var items = rows.OrderByDescending(row => row.Event.At).DistinctBy(row => row.Id).Take(limit).Select(row =>
        {
            var fields = row.Event.Fields;
            return new TimelineSummary(row.Id, row.Kind, row.Event.At, row.Service,
                fields.GetValueOrDefault("route") as string, fields.GetValueOrDefault("method") as string,
                fields.GetValueOrDefault("status") as int?, fields.GetValueOrDefault("duration_ms") as double?,
                fields.GetValueOrDefault("outcome") as string, fields.GetValueOrDefault("reason") as string);
        }).ToArray();
        return new(items);
    }

    internal async Task<TimelineDetail> TimelineAsync(string id, CancellationToken ct)
    {
        var rows = await EventsAsync($"timeline_id={Quote(id)}", 256, "forward", ct);
        var ordered = rows.Where(r => r.Id == id).OrderBy(r => r.Event.At)
            .ThenBy(r => r.Event.Fields.GetValueOrDefault("offset_ms") as double? ?? 0)
            .Select(r => r.Event).ToArray();
        if (ordered.Length == 0) throw new KeyNotFoundException();
        return new(id, ordered);
    }

    private async Task<List<StoredEvent>> EventsAsync(string filter, int limit, string direction, CancellationToken ct)
    {
        var end = DateTimeOffset.UtcNow;
        var start = end.AddDays(-30);
        var query = new Dictionary<string, string?>
        {
            ["query"] = "{service_name=~\"opgaver-api|opgaver-dmr-http\"} | " + filter,
            ["start"] = start.ToString("O"), ["end"] = end.ToString("O"),
            ["direction"] = direction, ["limit"] = limit.ToString(CultureInfo.InvariantCulture)
        };
        var result = await QueryAsync("Loki", "loki/api/v1/query_range", query, "streams", ct);
        var events = new List<StoredEvent>();
        foreach (var stream in result.EnumerateArray())
        {
            if (!stream.TryGetProperty("stream", out var labels) || !stream.TryGetProperty("values", out var values)) continue;
            var service = Label(labels, "service_name");
            if (!IsService(service)) continue;
            foreach (var tuple in values.EnumerateArray())
            {
                if (tuple.ValueKind != JsonValueKind.Array || tuple.GetArrayLength() < 2) continue;
                // Loki may group structured metadata into stream labels or attach it to the entry.
                var metadata = tuple.GetArrayLength() >= 3 ? tuple[2] : default;
                if (metadata.ValueKind == JsonValueKind.Object && metadata.TryGetProperty("structuredMetadata", out var categorized))
                    metadata = categorized;
                string Field(string key)
                {
                    if (metadata.ValueKind == JsonValueKind.Object && metadata.TryGetProperty(key, out var value))
                        return value.ValueKind == JsonValueKind.String ? value.GetString()! : value.ToString();
                    return Label(labels, key);
                }
                var id = Field("timeline_id");
                var name = Field("event_key");
                var kind = Field("kind");
                if (!IsId(id) || !EventIds.TryGetValue(name, out var expectedId) || kind is not ("http" or "job")) continue;
                if (!DateTimeOffset.TryParse(Field("occurred_at"), CultureInfo.InvariantCulture,
                        DateTimeStyles.AssumeUniversal, out var at))
                {
                    if (!long.TryParse(tuple[0].GetString(), CultureInfo.InvariantCulture, out var ns) || ns <= 0) continue;
                    at = DateTimeOffset.FromUnixTimeMilliseconds(ns / 1_000_000);
                }
                if (at < start || at > end) continue;
                var fields = new Dictionary<string, object>();
                if (int.TryParse(Field("event_id"), out var eventId) && eventId == expectedId)
                    fields["event_id"] = eventId;
                var severity = Field("severity_text");
                if (severity.Length == 0) severity = Field("detected_level");
                var level = severity.ToLowerInvariant() switch
                {
                    "trace" => "Trace", "debug" => "Debug", "info" or "information" => "Information",
                    "warn" or "warning" => "Warning", "error" => "Error", "fatal" or "critical" => "Critical", _ => null
                };
                if (level != null) fields["level"] = level;
                foreach (var numeric in new[] { "duration_ms", "offset_ms", "stored", "expected", "missing", "pending" })
                    if (Number(Field(numeric)) is { } n) fields[numeric] = n;
                if (int.TryParse(Field("status"), out var status) && status is >= 100 and <= 599) fields["status"] = status;
                var method = Field("method");
                if (IsMethod(method) || method == "JOB") fields["method"] = method;
                var route = Field("route");
                if (route == "image-sync" || IsKnownRoute(route)) fields["route"] = route;

                AddEnum("lookup_kind", Field("lookup_kind") is "plate" or "vin" or "invalid");
                AddEnum("dataset", Field("dataset") is "countries" or "pokemon" or "rickandmorty" or "minecraft");
                AddEnum("outcome", Outcomes.Contains(Field("outcome")));
                AddEnum("reason", Field("reason") is "example" or "slow" or "error" or "job");
                if (DateTimeOffset.TryParse(Field("retry_at"), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var retry))
                    fields["retry_at"] = retry.ToUniversalTime().ToString("O");
                if (IsId(Field("previous_run_id"))) fields["previous_run_id"] = Field("previous_run_id");
                events.Add(new(id, kind, service, new TimelineEvent(at.ToUniversalTime(), name, fields)));

                void AddEnum(string key, bool permitted)
                {
                    if (permitted) fields[key] = Field(key);
                }
            }
        }
        return events;
    }
}
