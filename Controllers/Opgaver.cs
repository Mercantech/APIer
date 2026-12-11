using Microsoft.AspNetCore.Mvc;
using OpgaverAPI.Services;

namespace OpgaverAPI.Controllers
{
    [ApiController]
    [Route("[controller]")]
    public class OpgaverController : ControllerBase
    {
        private readonly ILogger<OpgaverController> _logger;
        private readonly IEndpointStatsService _stats;
        private readonly CountryImageLinks _countryImages;

        public OpgaverController(ILogger<OpgaverController> logger, IEndpointStatsService stats, CountryImageLinks countryImages)
        {
            _logger = logger;
            _stats = stats;
            _countryImages = countryImages;
        }

        /// <summary>
        /// Henter data om dieselpriser.
        /// </summary>
        [HttpGet("Diesel")]
        public IActionResult GetDiesel()
        {
            LogCall("Diesel");
            var filePath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "diesel.json");
            var jsonData = System.IO.File.ReadAllText(filePath);
            return Content(jsonData, "application/json");
        }

        /// <summary>
        /// Henter data om Miles95 benzinpriser.
        /// </summary>
        [HttpGet("Miles95")]
        public IActionResult GetMiles95()
        {
            LogCall("Miles95");
            var filePath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "miles95.json");
            var jsonData = System.IO.File.ReadAllText(filePath);
            return Content(jsonData, "application/json");
        }

        /// <summary>
        /// Henter data fra Bilbasen.
        /// </summary>
        [HttpGet("Bilbasen")]
        public IActionResult GetBilbasen()
        {
            LogCall("Bilbasen");
            var filePath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "bilbasen.json");
            var jsonData = System.IO.File.ReadAllText(filePath);
            return Content(jsonData, "application/json");
        }

        /// <summary>
        /// Henter en liste af Wordle-ord.
        /// </summary>
        [HttpGet("Wordle")]
        public IActionResult GetWordleWords()
        {
            LogCall("Wordle");
            var filePath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "wordle.json");
            var jsonData = System.IO.File.ReadAllText(filePath);
            return Content(jsonData, "application/json");
        }

        /// <summary>
        /// Henter rå lande-data.
        /// </summary>
        [HttpGet("CountriesRAW")]
        public IActionResult GetCountries()
        {
            LogCall("CountriesRAW");
            var filePath = Path.Combine(Directory.GetCurrentDirectory(), "JSON", "countries.json");
            var jsonData = System.IO.File.ReadAllText(filePath);
            return Content(_countryImages.RawForResponse(jsonData, Request), "application/json");
        }

        /// <summary>
        /// Kald pr. HTTP-metode og ruteskabelon på tværs af API-tjenesterne. Et kald til denne rute tæller også.
        /// </summary>
        [HttpGet("Stats")]
        public async Task<IActionResult> GetStats(CancellationToken ct)
        {
            Response.Headers.CacheControl = "no-store";
            IReadOnlyList<EndpointStatRow> snapshot;
            try
            {
                snapshot = await _stats.ReadSnapshotAsync(ct);
            }
            catch (Exception ex) when (ex is Npgsql.NpgsqlException or TimeoutException)
            {
                _logger.LogWarning(ex, "Kunne ikke hente endpoint-statistik");
                return Problem(statusCode: StatusCodes.Status503ServiceUnavailable, title: "Statistikken er midlertidigt utilgængelig.");
            }

            var flat = snapshot.Select(x =>
            {
                var category = EndpointCategoryMap.Resolve(x.Path);
                return new
                {
                    method = x.Method,
                    path = x.Path,
                    calls = x.Calls,
                    lastCalledAt = x.LastCalledAt,
                    category,
                    categoryTitle = EndpointCategoryMap.TitleFor(category)
                };
            }).ToList();

            var categories = EndpointCategoryMap.Categories
                .Select(c =>
                {
                    var eps = flat.Where(e => e.category == c.Id).ToList();
                    return new
                    {
                        id = c.Id,
                        title = c.Title,
                        totalCalls = eps.Sum(e => e.calls),
                        endpointCount = eps.Count,
                        endpoints = eps
                    };
                })
                .Where(c => c.endpointCount > 0 || c.id is not "other")
                .ToList();

            long LegacyCalls(string path) => snapshot.FirstOrDefault(e => e.Method == "GET" && e.Path == path)?.Calls ?? 0;

            return Ok(new
            {
                // Legacy-kompatibilitet (katalog / elev-øvelser)
                DieselCalls = LegacyCalls("/Opgaver/Diesel"),
                Miles95Calls = LegacyCalls("/Opgaver/Miles95"),
                BilbasenCalls = LegacyCalls("/Opgaver/Bilbasen"),
                WordleCalls = LegacyCalls("/Opgaver/Wordle"),
                CountriesCalls = LegacyCalls("/Opgaver/CountriesRAW"),

                // Fuld hybrid-status på tværs af alle kategorier
                totalCalls = flat.Sum(x => x.calls),
                endpointCount = flat.Count,
                categoryCount = categories.Count(c => c.endpointCount > 0),
                source = "memory+postgres",
                categories,
                endpoints = flat
            });
        }

        private void LogCall(string name)
        {
            var userAgent = Request.Headers.UserAgent.ToString();
            var ipAddress = HttpContext.Connection.RemoteIpAddress?.ToString();
            _logger.LogInformation(
                "{Endpoint} called by IP: {IpAddress}, User-Agent: {UserAgent}",
                name, ipAddress, userAgent);
        }
    }
}
