using Microsoft.AspNetCore.Mvc.Controllers;
using OpgaverAPI.Services;

namespace OpgaverAPI.Middleware;

public sealed class EndpointStatsMiddleware(RequestDelegate next, IConfiguration configuration)
{
    private readonly bool _hasSwagger = !configuration.GetValue<bool>("MotorregisterOnly");

    public Task InvokeAsync(HttpContext context, IEndpointStatsService stats)
    {
        if (context.GetEndpoint() is RouteEndpoint endpoint
            && endpoint.Metadata.GetMetadata<ControllerActionDescriptor>() != null
            && endpoint.Metadata.GetMetadata<HttpMethodMetadata>() is { } methods)
        {
            var method = methods.HttpMethods.FirstOrDefault(m => m.Equals(context.Request.Method, StringComparison.OrdinalIgnoreCase));
            if (method != null)
                stats.Track(method, EndpointStatRoutes.CanonicalPath(endpoint.RoutePattern));
        }
        else if (_hasSwagger && HttpMethods.IsGet(context.Request.Method))
        {
            // Swashbuckle serves these two documents in middleware. A visit via /swagger or
            // /swagger/ redirects to index.html, so count the document only once.
            var path = context.Request.Path.Value;
            if (string.Equals(path, "/swagger/index.html", StringComparison.OrdinalIgnoreCase))
                stats.Track("GET", EndpointStatRoutes.SwaggerUi);
            else if (string.Equals(path, EndpointStatRoutes.SwaggerDocument, StringComparison.OrdinalIgnoreCase))
                stats.Track("GET", EndpointStatRoutes.SwaggerDocument);
        }
        return next(context);
    }
}
