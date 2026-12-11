using System.Collections.Concurrent;
using System.Diagnostics;
using System.Diagnostics.Metrics;
using OpenTelemetry;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;

namespace OpgaverAPI.Telemetry;

internal static class TeachingTelemetryRegistration
{
    internal static void AddTeachingTelemetry(this IServiceCollection services, IConfiguration config)
    {
        services.AddSingleton<TeachingTelemetry>();
        if (string.IsNullOrWhiteSpace(config["OTEL_EXPORTER_OTLP_ENDPOINT"])) return;

        services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService(TeachingTelemetry.ServiceName(config), serviceInstanceId: TeachingTelemetry.InstanceId))
            .WithMetrics(metrics => metrics
                .AddMeter(TeachingTelemetry.Scope)
                .SetExemplarFilter(ExemplarFilterType.AlwaysOff)
                .AddView(TeachingTelemetry.HttpInstrument, new ExplicitBucketHistogramConfiguration
                {
                    Boundaries = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 15000, 60000]
                })
                .AddView(TeachingTelemetry.JobInstrument, new ExplicitBucketHistogramConfiguration
                {
                    Boundaries = [1, 5, 15, 30, 60, 300, 900, 3600, 14400]
                })
                .AddOtlpExporter());
    }
}

public sealed class TeachingTelemetry : IDisposable
{
    internal const string Scope = "Apier.Teaching";
    internal const string HttpInstrument = "apier.http.duration";
    internal const string JobInstrument = "apier.image_sync.duration";
    internal static readonly string InstanceId = Guid.NewGuid().ToString("N");
    private readonly Meter _meter = new(Scope);
    private readonly Histogram<double> _httpDuration;
    private readonly Histogram<double> _jobDuration;
    private readonly ConcurrentDictionary<(string Method, string Route, int Status), Measurement<double>> _firstHttp = new();
    private readonly ConcurrentDictionary<string, Measurement<double>> _firstJob = new();
    private readonly ILoggerFactory _factory;
    private readonly MeterProvider? _metrics;
    private readonly string _service;
    private readonly int _slowMilliseconds;
    private readonly int _examplesPerHour;
    private readonly int _extrasPerRoute;
    private readonly int _extrasPerService;
    private readonly Dictionary<(string Method, string Route, string Reason), int> _samples = new();
    private long _hour = -1;
    private int _extras;

    internal ILogger Logger { get; }
    internal bool Enabled { get; }

    public TeachingTelemetry(IConfiguration config, MeterProvider? metrics = null)
    {
        _metrics = metrics;
        _service = ServiceName(config);
        _httpDuration = _meter.CreateHistogram<double>(HttpInstrument, "ms");
        _jobDuration = _meter.CreateHistogram<double>(JobInstrument, "s");
        // A route may be called only once. Its first observation distinguishes a new
        // histogram from an existing one reappearing after an exporter outage.
        _meter.CreateObservableGauge("apier.http.first_observed", () => _firstHttp.Values, "s");
        _meter.CreateObservableGauge("apier.image_sync.first_observed", () => _firstJob.Values, "s");
        _slowMilliseconds = Math.Clamp(config.GetValue("Telemetry:SlowMilliseconds", 1000), 1, 600000);
        _examplesPerHour = Math.Clamp(config.GetValue("Telemetry:ExamplesPerRoutePerHour", 60), 0, 10000);
        _extrasPerRoute = Math.Clamp(config.GetValue("Telemetry:ExtrasPerRoutePerHour", 12), 0, 10000);
        _extrasPerService = Math.Clamp(config.GetValue("Telemetry:ExtrasPerServicePerHour", 120), 0, 100000);
        Enabled = !string.IsNullOrWhiteSpace(config["OTEL_EXPORTER_OTLP_ENDPOINT"]);

        // A separate factory is intentional: framework, database and ordinary application logs
        // may contain raw paths, SQL parameters or exceptions that do not belong in this dataset.
        _factory = LoggerFactory.Create(logging =>
        {
            if (!Enabled) return;
            logging.AddOpenTelemetry(options =>
            {
                options.SetResourceBuilder(ResourceBuilder.CreateEmpty().AddService(_service, serviceInstanceId: InstanceId));
                options.IncludeScopes = true;
                options.IncludeFormattedMessage = true;
                options.AddProcessor(new RemoveIncomingTraceContext());
                options.AddOtlpExporter();
            });
        });
        Logger = _factory.CreateLogger(Scope);
    }

    internal static string ServiceName(IConfiguration config) =>
        config.GetValue<bool>("MotorregisterOnly") ? "opgaver-dmr-http" : "opgaver-api";

    internal void RecordHttp(string method, string route, int status, double milliseconds)
    {
        _firstHttp.GetOrAdd((method, route, status), static (key, service) =>
            new Measurement<double>(UnixSeconds(), new("service", service), new("method", key.Method),
                new("route", key.Route), new("status", key.Status)), _service);
        TagList tags = new() { { "service", _service }, { "method", method }, { "route", route }, { "status", status } };
        _httpDuration.Record(milliseconds, tags);
    }

    internal void RecordJob(string outcome, double seconds)
    {
        _firstJob.GetOrAdd(outcome, static (key, service) =>
            new Measurement<double>(UnixSeconds(), new("service", service), new("outcome", key)), _service);
        _jobDuration.Record(seconds, new("service", _service), new("outcome", outcome));
    }

    private static double UnixSeconds() =>
        DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000d;

    internal string? Select(string method, string route, int status, double milliseconds, bool example)
    {
        var extraReason = status >= 500 ? "error" : milliseconds >= _slowMilliseconds ? "slow" : null;
        if (!example && extraReason == null) return null;

        lock (_samples)
        {
            var hour = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 3600;
            if (hour != _hour)
            {
                _samples.Clear();
                _extras = 0;
                _hour = hour;
            }
            if (example && Reserve((method, route, "example"), _examplesPerHour))
                return "example";
            // Exhausting the example quota must not hide a later incident on the same route.
            if (extraReason == null || _extras >= _extrasPerService || !Reserve((method, route, "extra"), _extrasPerRoute))
                return null;
            _extras++;
            return extraReason;
        }
    }

    private bool Reserve((string Method, string Route, string Reason) key, int limit)
    {
        var used = _samples.GetValueOrDefault(key);
        if (used >= limit) return false;
        _samples[key] = used + 1;
        return true;
    }

    public void Dispose()
    {
        // Flush while observable gauges can still supply the final request's first-seen timestamp.
        _metrics?.ForceFlush(2000);
        _factory.Dispose();
        _meter.Dispose();
    }

    private sealed class RemoveIncomingTraceContext : BaseProcessor<LogRecord>
    {
        public override void OnEnd(LogRecord record)
        {
            // Only our server-issued timeline ID correlates the teaching data. A caller
            // can supply traceparent/tracestate on an otherwise ordinary public request.
            record.TraceId = default;
            record.SpanId = default;
            record.TraceFlags = default;
            record.TraceState = null;
        }
    }
}
