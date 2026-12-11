using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.AspNetCore.Routing.Template;

namespace OpgaverAPI.Services;

internal sealed record StatRoute(string Method, string Path);

internal sealed class EndpointStatRoutes
{
    internal const string SwaggerUi = "/swagger";
    internal const string SwaggerDocument = "/swagger/v1/swagger.json";

    private readonly Dictionary<string, StatRoute> _known = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<(StatRoute Route, TemplateMatcher Matcher)> _goTemplates = [];

    internal EndpointStatRoutes(EndpointDataSource source)
    {
        foreach (var endpoint in source.Endpoints.OfType<RouteEndpoint>())
        {
            if (endpoint.Metadata.GetMetadata<ControllerActionDescriptor>() == null) continue;
            foreach (var method in endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? [])
            {
                var route = Add(method, CanonicalPath(endpoint.RoutePattern));
                // Earlier versions stored ASP.NET constraints such as {id:int}.
                if (endpoint.RoutePattern.RawText is { } raw)
                    _known[Key(method, EndpointStatsService.NormalizePath(raw))] = route;
            }
        }

        Add("GET", SwaggerUi);
        Add("GET", SwaggerDocument);

        using var resource = typeof(EndpointStatRoutes).Assembly.GetManifestResourceStream("OpgaverAPI.GoRoutes.json")
            ?? throw new InvalidOperationException("Go-rutekataloget mangler i API-buildet.");
        var routes = JsonSerializer.Deserialize<StatRoute[]>(resource, JsonSerializerOptions.Web)!;
        // Exact matches take precedence. Match old concrete Go paths only against published templates.
        foreach (var route in routes.OrderByDescending(r => r.Path.Count(c => c == '/')))
        {
            Add(route.Method, route.Path);
            if (route.Path.Contains('{'))
                _goTemplates.Add((route, new TemplateMatcher(TemplateParser.Parse(route.Path.TrimStart('/')), new())));
        }
    }

    internal IEnumerable<StatRoute> All => _known.Values.Distinct();

    internal StatRoute? Resolve(string method, string path)
    {
        path = EndpointStatsService.NormalizePath(path);
        if (_known.TryGetValue(Key(method, path), out var route)) return route;
        if (!path.StartsWith("/go/", StringComparison.OrdinalIgnoreCase)) return null;
        foreach (var (candidate, matcher) in _goTemplates)
        {
            if (candidate.Method.Equals(method, StringComparison.OrdinalIgnoreCase)
                && matcher.TryMatch(new PathString(path), new RouteValueDictionary())) return candidate;
        }
        return null;
    }

    private static string Key(string method, string path) => $"{method} {path}";

    private StatRoute Add(string method, string path)
    {
        var route = new StatRoute(method, path);
        _known[Key(method, path)] = route;
        return route;
    }

    internal static string CanonicalPath(RoutePattern pattern)
    {
        return "/" + string.Join("/", pattern.PathSegments.Select(segment =>
            string.Concat(segment.Parts.Select(part => part switch
            {
                RoutePatternParameterPart parameter => "{" + parameter.Name + "}",
                RoutePatternLiteralPart literal => literal.Content,
                RoutePatternSeparatorPart separator => separator.Content,
                _ => throw new InvalidOperationException("Ukendt del i rutens skabelon.")
            }))));
    }
}
