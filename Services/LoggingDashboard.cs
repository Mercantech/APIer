using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Memory;

namespace OpgaverAPI.Services;

public static class LoggingDashboardRegistration
{
    public static IServiceCollection AddLoggingDashboard(this IServiceCollection services, IConfiguration config)
    {
        AddStore("Prometheus", "http://opgaver-prometheus:9090/");
        AddStore("Loki", "http://opgaver-loki:3100/");
        services.AddSingleton<LoggingDashboard>();
        services.Configure<RateLimiterOptions>(options => options.AddPolicy("LoggingDashboard", context =>
            RateLimitPartition.GetFixedWindowLimiter(
                context.User.FindFirstValue("sub") ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "guest",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) })));
        return services;

        void AddStore(string name, string fallback)
        {
            services.AddHttpClient("Logging" + name, client =>
            {
                client.BaseAddress = new Uri((config[$"LoggingDashboard:{name}Url"] ?? fallback).TrimEnd('/') + "/");
                client.Timeout = TimeSpan.FromSeconds(28);
                client.MaxResponseContentBufferSize = 12 * 1024 * 1024;
                client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            }).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
            {
                AllowAutoRedirect = false,
                MaxConnectionsPerServer = 12,
                PooledConnectionLifetime = TimeSpan.FromMinutes(5)
            });
        }
    }
}

public sealed record StatusCount(int Status, double Calls);
public sealed record LoggingPoint(DateTimeOffset At, double? Calls, double? Errors, double? P95Ms, double? Jobs);
public sealed record LoggingRoute(string Service, string Method, string Route, double? Calls, double? Errors,
    double? P95Ms, IReadOnlyList<StatusCount> Statuses);
public sealed record JobCount(string Outcome, double Runs);
public sealed record LoggingOverview(DateTimeOffset From, DateTimeOffset To, int StepSeconds,
    IReadOnlyList<LoggingPoint> Points, IReadOnlyList<LoggingRoute> Routes, IReadOnlyList<JobCount> Jobs,
    double? Calls, double? Errors, double? P95Ms, double? JobRuns, IReadOnlyList<StatusCount> Statuses);
public sealed record TimelineSummary(string Id, string Kind, DateTimeOffset At, string Service,
    string? Route, string? Method, int? Status, double? DurationMs, string? Outcome, string? Reason);
public sealed record TimelineList(IReadOnlyList<TimelineSummary> Items);
public sealed record TimelineEvent(DateTimeOffset At, string Name, IReadOnlyDictionary<string, object> Fields);
public sealed record TimelineDetail(string Id, IReadOnlyList<TimelineEvent> Events);

/// <summary>Reads a fixed set of queries from the private stores. Dashboard clients cannot submit queries.</summary>
public sealed partial class LoggingDashboard(IHttpClientFactory clients, EndpointDataSource endpoints) : IDisposable
{
    internal const string Api = "opgaver-api";
    internal const string Motor = "opgaver-dmr-http";
    private readonly MemoryCache _cache = new(new MemoryCacheOptions { SizeLimit = 128 });
    private readonly SemaphoreSlim[] _overviewGates = Enumerable.Range(0, 4).Select(_ => new SemaphoreSlim(1)).ToArray();

    private readonly Lazy<HashSet<(string Method, string Route)>> _routes = new(() =>
    {
        var known = new HashSet<(string Method, string Route)>();
        foreach (var endpoint in endpoints.Endpoints.OfType<RouteEndpoint>())
        {
            foreach (var method in endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? [])
                known.Add((method, EndpointStatRoutes.CanonicalPath(endpoint.RoutePattern)));
        }
        known.Add(("GET", EndpointStatRoutes.SwaggerUi));
        known.Add(("GET", EndpointStatRoutes.SwaggerDocument));
        return known;
    });

    internal bool IsKnownRoute(string route) => route.Length <= 256 && _routes.Value.Any(x => x.Route == route);

    private async Task<JsonElement> QueryAsync(string store, string path, Dictionary<string, string?> query,
        string resultType, CancellationToken ct)
    {
        using var client = clients.CreateClient("Logging" + store);
        using var request = new HttpRequestMessage(HttpMethod.Get, path + QueryString.Create(query));
        using var response = await client.SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
        using var content = await response.Content.ReadAsStreamAsync(ct);
        using var document = await JsonDocument.ParseAsync(content, cancellationToken: ct);
        var root = document.RootElement;
        if (!root.TryGetProperty("status", out var status) || status.GetString() != "success"
            || !root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object
            || !data.TryGetProperty("resultType", out var type) || type.GetString() != resultType
            || !data.TryGetProperty("result", out var result) || result.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Uventet svar fra telemetrilageret.");
        return result.Clone();
    }

    private static double? Number(string? value) =>
        double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) &&
        double.IsFinite(n) && n >= 0 ? n : null;

    internal static bool IsId(string? value) => value is { Length: 32 } && value.All(c => char.IsAsciiHexDigitLower(c));
    internal static bool IsService(string? name) => name is Api or Motor;
    internal static bool IsMethod(string? method) => method is "GET" or "POST" or "PUT" or "PATCH" or "DELETE" or "OPTIONS" or "HEAD" or "CONNECT" or "TRACE";
    public void Dispose()
    {
        _cache.Dispose();
        foreach (var gate in _overviewGates) gate.Dispose();
    }
}
