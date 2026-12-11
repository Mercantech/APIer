namespace OpgaverAPI.Telemetry;

internal enum TeachingEvent
{
    HttpStart = 1000, HttpFinish = 1001,
    CountryQuery = 1100, CountryResult = 1101,
    VehicleValidate = 1200, VehicleQuery = 1201, VehicleResult = 1202,
    JobStart = 2000, JobDataset = 2001, JobFinish = 2002, JobDatasetStart = 2003
}

// Source-generated message templates keep the field names, event IDs and severity visible in C#.
internal static partial class TeachingEvents
{
    internal static string Key(this TeachingEvent value) => value switch
    {
        TeachingEvent.HttpStart => "http.start",
        TeachingEvent.HttpFinish => "http.finish",
        TeachingEvent.CountryQuery => "country.query",
        TeachingEvent.CountryResult => "country.result",
        TeachingEvent.VehicleValidate => "vehicle.validate",
        TeachingEvent.VehicleQuery => "vehicle.query",
        TeachingEvent.VehicleResult => "vehicle.result",
        TeachingEvent.JobStart => "job.start",
        TeachingEvent.JobDatasetStart => "job.dataset.start",
        TeachingEvent.JobDataset => "job.dataset",
        TeachingEvent.JobFinish => "job.finish",
        _ => throw new ArgumentOutOfRangeException(nameof(value))
    };

    [LoggerMessage((int)TeachingEvent.HttpStart, LogLevel.Information, "API-kaldet er begyndt")]
    internal static partial void HttpStart(ILogger log);

    [LoggerMessage(EventId = (int)TeachingEvent.HttpFinish, Message = "API-kaldet sluttede med {status} efter {duration_ms} ms ({outcome})")]
    internal static partial void HttpFinish(ILogger log, LogLevel level, int status, double duration_ms, string outcome);

    [LoggerMessage((int)TeachingEvent.CountryQuery, LogLevel.Information, "Søger i MongoDB")]
    internal static partial void CountryQuery(ILogger log);

    [LoggerMessage(EventId = (int)TeachingEvent.CountryResult, Message = "Landesøgningen gav {outcome}")]
    internal static partial void CountryResult(ILogger log, LogLevel level, string outcome);

    [LoggerMessage((int)TeachingEvent.VehicleValidate, LogLevel.Information, "Validering af opslagstypen {lookup_kind} gav {outcome}")]
    internal static partial void VehicleValidate(ILogger log, string lookup_kind, string outcome);

    [LoggerMessage((int)TeachingEvent.VehicleQuery, LogLevel.Information, "Søger i PostgreSQL med opslagstypen {lookup_kind}")]
    internal static partial void VehicleQuery(ILogger log, string lookup_kind);

    [LoggerMessage(EventId = (int)TeachingEvent.VehicleResult, Message = "Køretøjsopslaget af typen {lookup_kind} gav {outcome}")]
    internal static partial void VehicleResult(ILogger log, LogLevel level, string lookup_kind, string outcome);

    [LoggerMessage((int)TeachingEvent.JobStart, LogLevel.Information, "Billedsynkroniseringen er begyndt")]
    internal static partial void JobStart(ILogger log);

    [LoggerMessage(EventId = (int)TeachingEvent.JobDataset, Message = "Datasæt {dataset}: {stored} af {expected} gemt, {missing} mangler ved kilden, {pending} afventer. Udfald: {outcome}")]
    internal static partial void JobDataset(ILogger log, LogLevel level, string dataset, int stored, int expected, int missing, int pending, string outcome);

    [LoggerMessage(EventId = (int)TeachingEvent.JobFinish, Message = "Billedsynkroniseringen sluttede med {outcome} efter {duration_ms} ms")]
    internal static partial void JobFinish(ILogger log, LogLevel level, string outcome, double duration_ms);

    [LoggerMessage((int)TeachingEvent.JobDatasetStart, LogLevel.Information, "Starter billedsynkronisering for {dataset}")]
    internal static partial void JobDatasetStart(ILogger log, string dataset);
}
