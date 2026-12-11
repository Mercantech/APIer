using System.Diagnostics;
using System.Runtime.CompilerServices;
using OpgaverAPI.Services;
using OpgaverAPI.Telemetry;

namespace OpgaverAPI.Middleware;

public sealed class TeachingRequestMiddleware(RequestDelegate next, IConfiguration config)
{
    private readonly bool _hasSwagger = !config.GetValue<bool>("MotorregisterOnly");
    private readonly ConditionalWeakTable<RouteEndpoint, string> _templates = new();

    public async Task InvokeAsync(HttpContext context, TeachingTelemetry telemetry)
    {
        var target = telemetry.Enabled ? GetRoute(context) : null;
        if (target == null)
        {
            await next(context);
            return;
        }

        var (method, route) = target.Value;
        var started = Stopwatch.GetTimestamp();
        var startedAt = DateTimeOffset.UtcNow;
        var example = (HttpMethods.IsGet(method) && route.Equals("/api/Countries/name/{commonName}", StringComparison.OrdinalIgnoreCase))
            || (HttpMethods.IsPost(method) && route.Equals("/api/v1/motorregister/lookup", StringComparison.OrdinalIgnoreCase));
        LookupTimeline? lookup = example ? new(started) : null;
        if (lookup != null) context.Features.Set(lookup);

        var status = StatusCodes.Status500InternalServerError;
        try
        {
            await next(context);
            status = context.Response.StatusCode;
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            status = 499;
            throw;
        }
        finally
        {
            var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            telemetry.RecordHttp(method, route, status, elapsed);
            var reason = telemetry.Select(method, route, status, elapsed, lookup?.HasSteps == true);
            if (reason != null)
            {
                var timeline = new TeachingTimeline(telemetry.Logger, "http", method, route, started, startedAt);
                using (timeline.Event(TeachingEvent.HttpStart, 0))
                    TeachingEvents.HttpStart(telemetry.Logger);
                lookup?.Write(timeline, telemetry.Logger);
                using (timeline.Event(TeachingEvent.HttpFinish, elapsed, reason))
                    TeachingEvents.HttpFinish(telemetry.Logger, status >= 500 ? LogLevel.Error : LogLevel.Information,
                        status, Math.Round(elapsed, 3), Outcome(status));
            }
        }
    }

    private (string Method, string Route)? GetRoute(HttpContext context)
    {
        if (context.GetEndpoint() is RouteEndpoint endpoint &&
            endpoint.Metadata.GetMetadata<HttpMethodMetadata>() is { } methods &&
            methods.HttpMethods.FirstOrDefault(m => m.Equals(context.Request.Method, StringComparison.OrdinalIgnoreCase)) is { } method)
            return (method, _templates.GetValue(endpoint, static e => EndpointStatRoutes.CanonicalPath(e.RoutePattern)));

        if (_hasSwagger && HttpMethods.IsGet(context.Request.Method))
        {
            var path = context.Request.Path.Value;
            if (string.Equals(path, "/swagger/index.html", StringComparison.OrdinalIgnoreCase)) return ("GET", EndpointStatRoutes.SwaggerUi);
            if (string.Equals(path, EndpointStatRoutes.SwaggerDocument, StringComparison.OrdinalIgnoreCase)) return ("GET", EndpointStatRoutes.SwaggerDocument);
        }
        return null;
    }

    private static string Outcome(int status) => status switch
    {
        400 => "invalid", 401 => "unauthenticated", 403 => "forbidden", 404 => "missing",
        409 => "ambiguous", 429 => "limited", 499 => "cancelled", 503 => "unavailable",
        >= 500 => "error", >= 400 => "client-error", >= 300 => "redirect", _ => "success"
    };
}
