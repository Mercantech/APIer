using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

internal record Endpoint(string Method, string Route)
{
    public string Key => $"{Method.ToUpperInvariant()} {(Route == "/" ? "/" : Route.TrimEnd('/'))}";
}

internal class Shape
{
    public string? Kind { get; init; }
    public string[] Keys { get; init; } = [];
    public bool Nonempty { get; init; }
    public string? Contains { get; init; }
    [JsonPropertyName("equals")]
    public Dictionary<string, JsonNode?> EqualsFields { get; init; } = [];
}

internal sealed class Check : Shape
{
    public required string Method { get; init; }
    public required string Route { get; init; }
    public string? Path { get; init; }
    public string? Case { get; init; }
    public required int Status { get; init; }
    public Dictionary<string, string> Capture { get; init; } = [];
    public Shape[] Alternatives { get; init; } = [];
    public Endpoint Endpoint => new(Method, Route);
}

internal static class Contracts
{
    internal static readonly Uri Origin = new("https://api-opgaver.mercantec.tech");
    internal static readonly string Folder = Path.Combine("ops", "endpoint-checks");
    internal static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    internal static T[] Read<T>(string file) => JsonSerializer.Deserialize<T[]>(File.ReadAllText(file), Options)
        ?? throw new InvalidDataException($"Tom kontraktfil: {file}");

    internal static Check[] LiveChecks() => [.. Read<Check>(Path.Combine(Folder, "public.json")),
        .. Read<Check>(Path.Combine(Folder, "access.json"))];

    internal static List<string> Coverage(JsonNode swagger, IReadOnlyList<Check> checks)
    {
        var problems = new List<string>();
        var paths = swagger["paths"]?.AsObject() ?? throw new InvalidDataException("Swagger mangler paths.");
        var methods = new[] { "get", "post", "put", "patch", "delete", "head", "options", "trace" };
        var published = paths.SelectMany(path => path.Value!.AsObject()
            .Where(item => methods.Contains(item.Key))
            .Select(item => new Endpoint(item.Key, path.Key).Key)).ToHashSet(StringComparer.Ordinal);
        var goRoutes = JsonNode.Parse(File.ReadAllText(Path.Combine("go", "routes.json")))!.AsArray();
        foreach (var route in goRoutes)
            published.Add(new Endpoint((string)route!["method"]!, (string)route["path"]!).Key);

        var exercised = checks.Select(check => check.Endpoint.Key).ToHashSet();
        var isolated = new HashSet<string>();
        foreach (var suite in new[] { "protected", "integration" })
            foreach (var endpoint in Read<Endpoint>(Path.Combine(Folder, suite, "operations.json")))
                isolated.Add(endpoint.Key);
        exercised.UnionWith(isolated);

        foreach (var key in published.Except(exercised).Order()) problems.Add($"Mangler test: {key}");
        foreach (var key in exercised.Except(published).Order()) problems.Add($"Forældet test: {key}");
        foreach (var check in checks.Where(check => check.Status != 200))
            if (!isolated.Contains(check.Endpoint.Key))
                problems.Add($"Mangler positiv integrationstest: {check.Endpoint.Key}");
        foreach (var key in published.Where(key => key.StartsWith("GET ", StringComparison.Ordinal)))
            if (!checks.Any(c => c.Endpoint.Key == key)) problems.Add($"Mangler produktionscheck: {key}");
        Console.WriteLine($"Rutedækning: {published.Intersect(exercised).Count()}/{published.Count} operationer.");
        return problems;
    }

    internal static Uri RequestUri(Check check, IDictionary<string, string> bindings)
    {
        if (check.Method is not ("GET" or "HEAD" or "OPTIONS"))
            throw new InvalidDataException("Produktionstesten tillader kun læsning.");
        var path = Regex.Replace(check.Path ?? check.Route, @"\{var:(\w+)\}", match =>
            bindings.TryGetValue(match.Groups[1].Value, out var value) ? Uri.EscapeDataString(value)
                : throw new InvalidDataException($"Mangler testværdi: {match.Groups[1].Value}"));
        if (!path.StartsWith('/') || path.StartsWith("//") || path.Contains('\\') || path.Contains('#') ||
            path.Contains('{') || path.Contains('}'))
            throw new InvalidDataException("Ugyldig sti i testdata.");
        var uri = new Uri(Origin, path);
        var actual = uri.AbsolutePath.Trim('/').Split('/');
        var template = check.Route.Trim('/').Split('/');
        if (actual.Length != template.Length || !template.Zip(actual).All(pair =>
            pair.First.StartsWith('{') && pair.First.EndsWith('}') && pair.Second.Length > 0 || pair.First == pair.Second))
            throw new InvalidDataException("Testens URL matcher ikke ruteskabelonen.");
        return uri;
    }
}
