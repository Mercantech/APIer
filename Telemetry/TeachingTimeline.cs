using System.Diagnostics;
using System.Globalization;
using OpgaverAPI.Services;

namespace OpgaverAPI.Telemetry;

// The server creates this ID independently of identifiers supplied by the caller.
internal sealed class TeachingTimeline(ILogger log, string kind, string method, string route, long started, DateTimeOffset startedAt)
{
    internal string Id { get; } = Guid.NewGuid().ToString("N");
    internal double Elapsed => Stopwatch.GetElapsedTime(started).TotalMilliseconds;

    internal IDisposable? Event(TeachingEvent id, double offset, string? reason = null,
        DateTimeOffset? retryAt = null, string? previousRunId = null)
    {
        var fields = new Dictionary<string, object>
        {
            ["timeline_id"] = Id, ["kind"] = kind, ["method"] = method, ["route"] = route,
            ["event_key"] = id.Key(), ["event_id"] = (int)id, ["offset_ms"] = Math.Round(offset, 3),
            ["occurred_at"] = startedAt.AddMilliseconds(offset).ToString("O", CultureInfo.InvariantCulture)
        };
        if (reason != null) fields["reason"] = reason;
        if (retryAt != null) fields["retry_at"] = retryAt.Value.ToString("O", CultureInfo.InvariantCulture);
        if (previousRunId != null) fields["previous_run_id"] = previousRunId;
        return log.BeginScope(fields);
    }
}

internal sealed class LookupTimeline(long started)
{
    private sealed record Step(double Offset, TeachingEvent Id, string? LookupKind, string? Outcome);
    private readonly List<Step> _steps = new(3);
    internal bool HasSteps => _steps.Count > 0;
    internal static LookupTimeline? From(HttpContext context) => context.Features.Get<LookupTimeline>();

    internal void CountryQuery() => Add(TeachingEvent.CountryQuery);
    internal void CountryResult(string outcome) => Add(TeachingEvent.CountryResult, outcome: outcome);
    internal void VehicleValidate(string kind, bool valid) => Add(TeachingEvent.VehicleValidate, kind, valid ? "valid" : "invalid");
    internal void VehicleQuery(string kind) => Add(TeachingEvent.VehicleQuery, kind);
    internal void VehicleResult(string kind, string outcome) => Add(TeachingEvent.VehicleResult, kind, outcome);

    private void Add(TeachingEvent id, string? kind = null, string? outcome = null)
    {
        // Never allow an invalid request's arbitrary kind/value or a database's unknown status into the log.
        if (kind is not (null or "plate" or "vin")) kind = "invalid";
        if (outcome is not (null or "valid" or "invalid" or "found" or "missing" or "ambiguous" or "unavailable" or "error"))
            outcome = "unavailable";
        if (_steps.Count < 8)
            _steps.Add(new(Stopwatch.GetElapsedTime(started).TotalMilliseconds, id, kind, outcome));
    }

    internal void Write(TeachingTimeline timeline, ILogger log)
    {
        foreach (var step in _steps)
        {
            using var scope = timeline.Event(step.Id, step.Offset);
            var level = step.Outcome is "error" or "unavailable" ? LogLevel.Error : LogLevel.Information;
            switch (step.Id)
            {
                case TeachingEvent.CountryQuery: TeachingEvents.CountryQuery(log); break;
                case TeachingEvent.CountryResult: TeachingEvents.CountryResult(log, level, step.Outcome!); break;
                case TeachingEvent.VehicleValidate: TeachingEvents.VehicleValidate(log, step.LookupKind!, step.Outcome!); break;
                case TeachingEvent.VehicleQuery: TeachingEvents.VehicleQuery(log, step.LookupKind!); break;
                case TeachingEvent.VehicleResult: TeachingEvents.VehicleResult(log, level, step.LookupKind!, step.Outcome!); break;
            }
        }
    }
}

internal sealed class ImageSyncTimeline
{
    private readonly TeachingTelemetry _telemetry;
    private readonly TeachingTimeline _timeline;
    internal string Id => _timeline.Id;

    internal ImageSyncTimeline(TeachingTelemetry telemetry, string? previousRunId)
    {
        _telemetry = telemetry;
        _timeline = new(telemetry.Logger, "job", "JOB", "image-sync", Stopwatch.GetTimestamp(), DateTimeOffset.UtcNow);
        using var scope = _timeline.Event(TeachingEvent.JobStart, 0, previousRunId: previousRunId);
        TeachingEvents.JobStart(telemetry.Logger);
    }

    internal void StartDataset(string dataset)
    {
        using var scope = _timeline.Event(TeachingEvent.JobDatasetStart, _timeline.Elapsed);
        TeachingEvents.JobDatasetStart(_telemetry.Logger, dataset);
    }

    internal void Dataset(DemoImageProgress result)
    {
        using var scope = _timeline.Event(TeachingEvent.JobDataset, _timeline.Elapsed, retryAt: result.RetryAfter);
        var level = result.State == "complete" ? LogLevel.Information : LogLevel.Warning;
        TeachingEvents.JobDataset(_telemetry.Logger, level, result.Dataset, result.Stored, result.Expected,
            result.SourceMissing, result.Pending, result.State);
    }

    internal void Finish(string outcome, DateTimeOffset? retryAt = null)
    {
        var elapsed = _timeline.Elapsed;
        _telemetry.RecordJob(outcome, elapsed / 1000);
        using var scope = _timeline.Event(TeachingEvent.JobFinish, elapsed, retryAt: retryAt);
        var level = outcome == "failed" ? LogLevel.Error : outcome == "pending" ? LogLevel.Warning : LogLevel.Information;
        TeachingEvents.JobFinish(_telemetry.Logger, level, outcome, Math.Round(elapsed, 3));
    }
}
