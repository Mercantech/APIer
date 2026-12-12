using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

if (args is not (["live"] or ["coverage", _]))
{
    Console.Error.WriteLine("Kør fra repoets rod med live eller coverage <swagger.json>.");
    return 2;
}

var results = new List<Result>();
var mode = args[0];
var output = Path.Combine("artifacts", "endpoint-checks");
Directory.CreateDirectory(output);
using var http = new HttpClient(new HttpClientHandler
{
    AllowAutoRedirect = false,
    UseCookies = false,
    AutomaticDecompression = DecompressionMethods.All
})
{
    BaseAddress = Contracts.Origin,
    Timeout = TimeSpan.FromSeconds(35),
    MaxResponseContentBufferSize = 64 * 1024 * 1024
};
http.DefaultRequestHeaders.UserAgent.ParseAdd("Mercantec-APIer-EndpointChecks/1.0");
try
{
    var checks = Contracts.LiveChecks();
    await Record("Rutedækning", null, async _ =>
    {
        var document = mode == "live" ? await http.GetStringAsync("/swagger/v1/swagger.json")
            : await File.ReadAllTextAsync(args[1]);
        var issues = Contracts.Coverage(JsonNode.Parse(document)!, checks);
        if (issues.Count > 0) throw new InvalidDataException(string.Join(" · ", issues));
    });
    if (mode == "live")
    {
        await Record("GET /swagger", null, async reportStatus =>
        {
            using var redirect = await http.GetAsync("/swagger");
            reportStatus((int)redirect.StatusCode);
            var destination = new Uri(Contracts.Origin, "/swagger/index.html");
            if (redirect.StatusCode != HttpStatusCode.MovedPermanently || redirect.Headers.Location is not { } location ||
                new Uri(redirect.RequestMessage!.RequestUri!, location) != destination)
                throw new InvalidDataException("Swagger-linket leder ikke til API-referencen.");
            using var page = await http.GetAsync(destination);
            if (!page.IsSuccessStatusCode || page.Content.Headers.ContentType?.MediaType != "text/html" ||
                !(await page.Content.ReadAsStringAsync()).Contains("Swagger UI", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Swagger UI kunne ikke åbnes.");
        });
        var bindings = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var check in checks)
        {
            await Record(check.Endpoint.Key, check, async reportStatus =>
            {
                using var request = new HttpRequestMessage(new HttpMethod(check.Method), Contracts.RequestUri(check, bindings));
                using var response = await http.SendAsync(request);
                reportStatus((int)response.StatusCode);
                await CheckResponse.Validate(check, response, bindings);
            });
        }
    }
}
catch (Exception error)
{
    results.Add(new Result("Indlæsning af testdefinitioner", null, null, null, false, 0, SafeMessage(error)));
}
var failures = results.Where(result => !result.Passed).ToArray();
var heading = $"{(mode == "live" ? "Produktion" : "Rutedækning i checkout")} · {results.Count - failures.Length}/{results.Count} kontroller bestået";
Console.WriteLine(heading);
await File.WriteAllTextAsync(Path.Combine(output, mode + ".json"),
    JsonSerializer.Serialize(results, new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true }));
if (Environment.GetEnvironmentVariable("GITHUB_STEP_SUMMARY") is { Length: > 0 } summary)
{
    var markdown = new StringBuilder("### ").AppendLine(heading).AppendLine();
    foreach (var failure in failures)
        markdown.Append("- `").Append(failure.Name).Append("` — ").AppendLine(failure.Message);
    markdown.AppendLine().AppendLine("Rapporten indeholder ruteskabelon, udfald og varighed for hver kontrol.");
    await File.AppendAllTextAsync(summary, markdown.ToString());
}
return failures.Length == 0 ? 0 : 1;

async Task Record(string name, Check? check, Func<Action<int>, Task> run)
{
    var timer = Stopwatch.StartNew();
    string? problem = null;
    int? actualStatus = null;
    try { await run(status => actualStatus = status); }
    catch (Exception error) { problem = SafeMessage(error); }
    results.Add(new(name, check?.Case, check?.Status, actualStatus, problem == null, timer.ElapsedMilliseconds, problem));
    Console.WriteLine($"{(problem == null ? "OK" : "FEJL")} {name} {check?.Case} ({timer.ElapsedMilliseconds} ms){(problem == null ? "" : " — " + problem)}");
}

// Keep response bodies, captured values and request credentials out of Actions logs.
static string SafeMessage(Exception error) => error switch
{
    InvalidDataException => error.Message,
    HttpRequestException transport => $"HTTP-forbindelse fejlede ({transport.StatusCode?.ToString() ?? transport.HttpRequestError.ToString()}).",
    OperationCanceledException => "HTTP-kaldet overskred tidsgrænsen.",
    JsonException => "Ugyldigt JSON eller ukendt kontraktfelt.",
    FileNotFoundException file => $"Mangler filen {Path.GetFileName(file.FileName)}.",
    _ => error.GetType().Name
};

internal record Result(string Name, string? Case, int? ExpectedStatus, int? ActualStatus, bool Passed, long DurationMs, string? Message);
