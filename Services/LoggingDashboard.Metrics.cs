using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace OpgaverAPI.Services;

public sealed partial class LoggingDashboard
{
    private sealed record Cell(string Service, string Method, string Route, string Status, string Bound, string Outcome, double Value);
    private sealed record Measure(string Raw, string FirstObserved, string Hourly, string Dimensions, string Select, string Graph);
    private const int Hour = 3600;

    internal async Task<LoggingOverview> OverviewAsync(int days, string? service, string? method, string? route, CancellationToken ct)
    {
        var key = (days, service, method, route);
        if (_cache.TryGetValue(key, out LoggingOverview? cached) && cached != null) return cached;
        var gate = _overviewGates[(int)((uint)key.GetHashCode() % (uint)_overviewGates.Length)];
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue(key, out cached) && cached != null) return cached;
            var overview = await BuildOverviewAsync(days, service, method, route, ct);
            return _cache.Set(key, overview, new MemoryCacheEntryOptions().SetSize(1).SetAbsoluteExpiration(TimeSpan.FromSeconds(20)));
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<LoggingOverview> BuildOverviewAsync(int days, string? service, string? method, string? route, CancellationToken ct)
    {
        var end = DateTimeOffset.FromUnixTimeMilliseconds(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        var start = end.AddDays(-days);
        var step = days switch { 1 => Hour, 7 => 2 * Hour, 30 => 12 * Hour, _ => 24 * Hour };
        var measures = SelectMeasures(service, method, route);
        // All rules in the group share their evaluation timestamp. Trimming both edges allows
        // live data in the last bucket without ever counting an hourly sample twice.
        var clock = await InstantAsync("last_over_time(apier:rollup:clock[90d])", end, ct);
        var clockValue = Vector(clock).Select(x => (double?)x.Value).SingleOrDefault();
        var edge = clockValue.HasValue ? Unix(clockValue.Value) : end.AddHours(-1);
        if (edge > end || end - edge > TimeSpan.FromMinutes(90)) throw new InvalidDataException("Ugyldigt måletidspunkt.");
        if (end - edge >= TimeSpan.FromHours(1) && clockValue.HasValue)
            throw new InvalidDataException("De periodiske målinger er forsinkede.");

        var firstFull = edge.AddDays(-days).AddHours(1);
        var firstPoint = edge.AddDays(-days).AddSeconds(step);
        var prefix = ReadCells(measures, start, firstFull, false, false, ct);
        var history = ReadCells(measures, firstFull, edge, true, false, ct);
        var tail = ReadCells(measures, edge, end, false, false, ct);
        var first = ReadCells(measures, firstFull, firstPoint, true, true, ct);
        var query = Expression(measures, step * 1000L, true, true);
        var chart = QueryAsync("Prometheus", "api/v1/query_range", new()
        {
            ["query"] = query, ["start"] = firstPoint.AddSeconds(step).ToString("O"), ["end"] = edge.ToString("O"),
            ["step"] = step.ToString(CultureInfo.InvariantCulture), ["timeout"] = "24s"
        }, "matrix", ct);
        await Task.WhenAll(prefix, history, tail, first, chart);

        var all = (await prefix).Concat(await history).Concat(await tail).ToArray();
        var statuses = Statuses(all);
        var jobs = all.Where(x => x.Outcome.Length > 0).GroupBy(x => x.Outcome)
            .Select(g => new JobCount(g.Key, g.Sum(s => s.Value))).OrderBy(x => x.Outcome).ToArray();
        var points = new List<LoggingPoint> { Point(firstPoint, (await prefix).Concat(await first)) };
        var matrix = Matrix(await chart).ToLookup(x => x.At.ToUnixTimeMilliseconds(), x => x.Cell);
        for (var t = firstPoint.AddSeconds(step); t <= edge; t = t.AddSeconds(step))
            points.Add(Point(t, matrix[t.ToUnixTimeMilliseconds()]));
        if (edge < end) points.Add(Point(end, await tail));
        return new LoggingOverview(start, end, step, points, Routes(all, service, method, route), jobs,
            Total(statuses), Errors(statuses), Quantile(all), jobs.Length == 0 ? null : jobs.Sum(x => x.Runs), statuses);
    }

    private IReadOnlyList<LoggingRoute> Routes(Cell[] all, string? service, string? method, string? route)
    {
        var routes = new Dictionary<(string Service, string Method, string Route), LoggingRoute>();
        foreach (var group in all.Where(x => x.Outcome.Length == 0 && IsService(x.Service)
                     && _routes.Value.Contains((x.Method, x.Route))).GroupBy(x => (x.Service, x.Method, x.Route)))
        {
            var k = group.Key;
            var statuses = Statuses(group);
            routes[k] = new(k.Service, k.Method, k.Route, Total(statuses), Errors(statuses), Quantile(group), statuses);
        }
        foreach (var (verb, path) in _routes.Value)
        {
            var owner = path.StartsWith("/api/v1/motorregister/", StringComparison.OrdinalIgnoreCase) ? Motor : Api;
            if ((service == null || service == owner) && (method == null || method == verb) && (route == null || route == path))
                routes.TryAdd((owner, verb, path), new(owner, verb, path, null, null, null, []));
        }
        return routes.Values.OrderByDescending(x => x.Calls).ThenBy(x => x.Route).ThenBy(x => x.Method).ToArray();
    }

    private static double? Total(StatusCount[] counts) => counts.Length == 0 ? null : counts.Sum(x => x.Calls);
    private static double? Errors(StatusCount[] counts) => counts.Length == 0 ? null : counts.Where(x => x.Status >= 500).Sum(x => x.Calls);

    private static StatusCount[] Statuses(IEnumerable<Cell> cells) => cells.Where(x => x.Status.Length > 0)
        .GroupBy(x => x.Status).Select(g => new StatusCount(int.Parse(g.Key, CultureInfo.InvariantCulture), g.Sum(x => x.Value)))
        .OrderBy(x => x.Status).ToArray();

    // Classic cumulative histogram with a +Inf bucket and positive millisecond boundaries.
    // Merge counts across buckets and instances before interpolating the quantile.
    private static double? Quantile(IEnumerable<Cell> cells)
    {
        var buckets = cells.Where(x => x.Bound.Length > 0).GroupBy(x => x.Bound)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.Value));
        if (!buckets.TryGetValue("+Inf", out var count) || count <= 0) return null;
        var target = 0.95 * count;
        double previousUpper = 0, previousCount = 0;
        foreach (var b in buckets.Where(x => x.Key != "+Inf")
                     .Select(x => (Upper: Number(x.Key), Count: x.Value)).Where(x => x.Upper.HasValue).OrderBy(x => x.Upper))
        {
            if (b.Count >= target && b.Count > previousCount)
                return previousUpper + (b.Upper!.Value - previousUpper) * (target - previousCount) / (b.Count - previousCount);
            previousUpper = b.Upper!.Value;
            previousCount = Math.Max(previousCount, b.Count);
        }
        return previousUpper;
    }

    private static LoggingPoint Point(DateTimeOffset time, IEnumerable<Cell> input)
    {
        var cells = input.ToArray();
        var counts = Statuses(cells);
        var jobs = cells.Where(x => x.Outcome.Length > 0).ToArray();
        return new(time, Total(counts), Errors(counts), Quantile(cells), jobs.Length == 0 ? null : jobs.Sum(s => s.Value));
    }

    private static List<Measure> SelectMeasures(string? service, string? method, string? route)
    {
        var labels = new List<string> { service == null ? "service=~\"opgaver-api|opgaver-dmr-http\"" : "service=" + Quote(service) };
        if (method != null) labels.Add("method=" + Quote(method));
        if (route != null) labels.Add("route=" + Quote(route));
        var select = "{" + string.Join(',', labels) + "}";
        const string http = "apier_http_duration_milliseconds";
        const string born = "apier_http_first_observed_seconds";
        List<Measure> measures = [
            new(http + "_count", born, "apier:http_requests:hour", "service,method,route,status", select, "status"),
            new(http + "_bucket", born, "apier:http_latency:hour", "service,method,route,le", select, "le")
        ];
        if (method == null && route == null && service != Motor)
            measures.Add(new("apier_image_sync_duration_seconds_count", "apier_image_sync_first_observed_seconds",
                "apier:image_runs:hour", "service,outcome", "{service=\"opgaver-api\"}", "outcome"));
        return measures;
    }

    private async Task<Cell[]> ReadCells(List<Measure> measures, DateTimeOffset from, DateTimeOffset to,
        bool hourly, bool graph, CancellationToken ct)
    {
        long ms = to.ToUnixTimeMilliseconds() - from.ToUnixTimeMilliseconds();
        if (ms <= 0) return [];
        var result = await InstantAsync(Expression(measures, ms, hourly, graph), to, ct);
        return Vector(result).Select(x => ToCell(x.Labels, x.Value)).Where(x => x != null).Select(x => x!).ToArray();
    }

    private static string Expression(List<Measure> measures, long milliseconds, bool hourly, bool graph)
    {
        var window = milliseconds.ToString(CultureInfo.InvariantCulture) + "ms";
        var parts = measures.Select(m =>
        {
            var expr = hourly ? $"sum_over_time({m.Hourly}{m.Select}[{window}])" : RawDelta(m, window, milliseconds);
            return $"sum by ({(graph ? m.Graph : m.Dimensions)}) ({expr})";
        });
        return string.Join(" or ", parts);
    }

    private static string RawDelta(Measure m, string w, long milliseconds)
    {
        // Keep this calculation aligned with the hourly recording rules. The first-observation
        // timestamp distinguishes a new series from a collector gap in a still-running process.
        var raw = m.Raw + m.Select;
        var first = m.FirstObserved + m.Select;
        var seconds = (milliseconds / 1000d).ToString("0.###", CultureInfo.InvariantCulture);
        var value = $"last_over_time({raw}[{w}])";
        var baseline = $"last_over_time({raw}[5m] offset {w})";
        var newSeries = $"((0 * {value}) and ignoring(le) (last_over_time({first}[{w}]) >= time() - {seconds}))";
        return $"clamp_min({value} - ({baseline} or {newSeries} or min_over_time({raw}[{w}])), 0)";
    }

    private Task<JsonElement> InstantAsync(string expression, DateTimeOffset end, CancellationToken ct) =>
        QueryAsync("Prometheus", "api/v1/query", new() { ["query"] = expression, ["time"] = end.ToString("O"), ["timeout"] = "24s" }, "vector", ct);

    private static string Quote(string value) => "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    private static string Label(JsonElement labels, string key) =>
        labels.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString()! : "";
    private static DateTimeOffset Unix(double seconds) => DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Round(seconds * 1000));

    private static Cell? ToCell(JsonElement labels, double value)
    {
        var status = Label(labels, "status");
        var bound = Label(labels, "le");
        var outcome = Label(labels, "outcome");
        if (status.Length > 0 && (!int.TryParse(status, out var code) || code is < 100 or > 599)) return null;
        if (bound.Length > 0 && bound != "+Inf" && !Number(bound).HasValue) return null;
        if (outcome.Length > 0 && outcome is not ("complete" or "pending" or "failed" or "cancelled")) return null;
        if (status.Length == 0 && bound.Length == 0 && outcome.Length == 0) return null;
        return new(Label(labels, "service"), Label(labels, "method"), Label(labels, "route"), status, bound, outcome, value);
    }

    private static IEnumerable<(JsonElement Labels, double Value)> Vector(JsonElement series)
    {
        foreach (var row in series.EnumerateArray())
            if (row.TryGetProperty("metric", out var labels) && row.TryGetProperty("value", out var pair)
                && pair.GetArrayLength() == 2 && Number(pair[1].GetString()) is { } value)
                yield return (labels, value);
    }

    private static IEnumerable<(DateTimeOffset At, Cell Cell)> Matrix(JsonElement series)
    {
        foreach (var row in series.EnumerateArray())
        {
            if (!row.TryGetProperty("metric", out var labels) || !row.TryGetProperty("values", out var values)) continue;
            foreach (var pair in values.EnumerateArray())
                if (pair.GetArrayLength() == 2 && Number(pair[1].GetString()) is { } value && ToCell(labels, value) is { } cell)
                    yield return (Unix(pair[0].GetDouble()), cell);
        }
    }
}
