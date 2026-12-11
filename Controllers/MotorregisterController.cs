using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;
using NpgsqlTypes;
using OpgaverAPI.Services;
using OpgaverAPI.Telemetry;

namespace OpgaverAPI.Controllers;

/// <summary>Mærker, modeller og varianter fra det aktive udtræk af Motorregistret.</summary>
[ApiController]
[Route("api/v1/motorregister")]
public sealed class MotorregisterController(IConfiguration configuration, ILogger<MotorregisterController> logger) : ControllerBase
{
    private readonly string _connectionString = configuration.GetConnectionString("Dmr")
        ?? configuration.GetConnectionString("DefaultConnection")
        ?? configuration["DefaultConnection"]
        ?? throw new InvalidOperationException("DMR mangler en PostgreSQL-forbindelse.");
    private readonly RecentVehicleLookups _recent = new(configuration, logger);

    public sealed record CatalogItem(string Id, string Name);

    public sealed record DatasetInfo(bool Ready, string? Scope = null, string? SourceName = null,
        DateTime? SourceTime = null, DateTime? ImportedAt = null, long RecordCount = 0, long? SampleLimit = null);

    public sealed record LookupRequest([Required, StringLength(8)] string Kind, [Required, StringLength(64)] string Value);
    public sealed record TechnicalField(string Name, string? Value, IReadOnlyDictionary<string, string>? Attributes,
        IReadOnlyList<TechnicalField>? Fields)
    {
        internal static TechnicalField FromXml(XElement element)
        {
            var attributes = element.Attributes().Where(a => !a.IsNamespaceDeclaration)
                .ToDictionary(a => a.Name.ToString(), a => a.Value);
            var value = element.HasElements ? string.Concat(element.Nodes().OfType<XText>().Select(text => text.Value)).Trim() : element.Value;
            return new TechnicalField(element.Name.LocalName, element.HasElements && value.Length == 0 ? null : value,
                attributes.Count == 0 ? null : attributes,
                element.HasElements ? element.Elements().Select(FromXml).ToArray() : null);
        }
    }

    public sealed record VehicleResult(DateTime SourceTime, string? Make, string? Model, string? Variant,
        TechnicalField TechnicalData);

    /// <summary>Find et registreret køretøj i det aktive landsudtræk efter nummerplade eller stelnummer.</summary>
    [HttpPost("lookup")]
    [Authorize(AuthenticationSchemes = "Mercantec")]
    [EnableRateLimiting("MotorregisterLookup")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<VehicleResult>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<VehicleResult>> Lookup(LookupRequest input, CancellationToken ct)
    {
        var timeline = LookupTimeline.From(HttpContext);
        if (input.Kind is not ("plate" or "vin"))
        {
            timeline?.VehicleValidate("invalid", false);
            return BadRequest(new { message = "Vælg nummerplade eller stelnummer." });
        }

        var key = input.Value.Trim().ToUpperInvariant();
        if (input.Kind == "plate")
            key = Regex.Replace(key, @"[\s-]+", "");
        if (key.Length == 0 || key.Any(char.IsControl))
        {
            timeline?.VehicleValidate(input.Kind, false);
            return BadRequest(new { message = "Indtast et gyldigt nummerplade- eller stelnummer." });
        }
        timeline?.VehicleValidate(input.Kind, true);

        VehicleResult result;
        try
        {
            timeline?.VehicleQuery(input.Kind);
            await using var db = new NpgsqlConnection(_connectionString);
            await db.OpenAsync(ct);
            await using var command = new NpgsqlCommand("SELECT * FROM dmr.lookup_vehicle(@kind,@key)", db)
            {
                CommandTimeout = 5
            };
            command.Parameters.AddWithValue("kind", input.Kind);
            command.Parameters.AddWithValue("key", key);
            await using var row = await command.ExecuteReaderAsync(ct);
            if (!await row.ReadAsync(ct))
            {
                timeline?.VehicleResult(input.Kind, "unavailable");
                return LookupUnavailable();
            }
            var status = row.GetString(0);
            if (status != "found")
            {
                timeline?.VehicleResult(input.Kind, status);
                return status switch
                {
                    "ambiguous" => Conflict(new { message = "Motorregistret har flere aktuelle oplysninger til dette opslag." }),
                    "missing" => NotFound(new { message = "Ingen registrerede køretøjer matcher i det seneste udtræk." }),
                    _ => LookupUnavailable()
                };
            }
            result = new VehicleResult(row.GetDateTime(1), OptionalText(row, 2), OptionalText(row, 3),
                OptionalText(row, 4), TechnicalField.FromXml(XElement.Parse(row.GetString(5))));
        }
        catch (PostgresException ex) when (IsMissingSchema(ex) || ex.SqlState == PostgresErrorCodes.UndefinedFunction)
        {
            timeline?.VehicleResult(input.Kind, "unavailable");
            return LookupUnavailable();
        }
        catch (NpgsqlException ex) when (ex.IsTransient)
        {
            timeline?.VehicleResult(input.Kind, "unavailable");
            return LookupUnavailable();
        }
        timeline?.VehicleResult(input.Kind, "found");
        if (Request.Headers["X-Mercantec-Demo"] == "1")
            await _recent.RecordAsync(input.Kind, result.Make, result.Model, ct);
        return result;
    }

    /// <summary>De ti seneste fund fra sidens køretøjsopslag med mærke, model, opslagstype og tidspunkt. Kræver Mercantec-login.</summary>
    [HttpGet("recent")]
    [Authorize(AuthenticationSchemes = "Mercantec")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<List<RecentVehicleLookup>>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<List<RecentVehicleLookup>>> Recent(CancellationToken ct)
    {
        var items = await _recent.ReadAsync(ct);
        if (items == null) return StatusCode(503, new { message = "Seneste opslag er midlertidigt utilgængelige." });
        return items;
    }

    private ObjectResult LookupUnavailable() =>
        StatusCode(503, new { message = "Køretøjsopslag er midlertidigt utilgængeligt." });

    private static string? OptionalText(NpgsqlDataReader row, int i) => row.IsDBNull(i) ? null : row.GetString(i);

    public sealed class CatalogPage
    {
        [StringLength(200)]
        public string? Q { get; set; }
        [Range(1, 1000)]
        public int Limit { get; set; } = 100;
        [Range(0, int.MaxValue)]
        public int Offset { get; set; }
    }

    /// <summary>Kilde, kildedato, importtid og om udtrækket er en stikprøve eller det fulde register.</summary>
    [HttpGet("dataset")]
    public async Task<ActionResult<DatasetInfo>> Dataset(CancellationToken ct)
    {
        const string sql = """
            SELECT d.scope, d.source_name, d.source_time, d.imported_at, d.record_count, d.sample_limit
            FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id = a.dataset_id WHERE a.singleton
            """;
        try
        {
            await using var db = new NpgsqlConnection(_connectionString);
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(sql, db);
            await using var result = await cmd.ExecuteReaderAsync(ct);
            if (!await result.ReadAsync(ct)) return new DatasetInfo(false);

            var scope = result.GetString(0);
            return new DatasetInfo(true, scope, result.GetString(1), result.GetDateTime(2),
                result.GetDateTime(3), result.GetInt64(4), scope == "sample" ? result.GetInt64(5) : null);
        }
        catch (PostgresException ex) when (IsMissingSchema(ex))
        {
            return new DatasetInfo(false);
        }
        catch (NpgsqlException ex) when (ex.IsTransient)
        {
            return StatusCode(503, "Motorregistrets database kan midlertidigt ikke kontaktes.");
        }
    }

    /// <summary>Køretøjsarter i udtrækket.</summary>
    [HttpGet("kinds")]
    public Task<ActionResult<List<CatalogItem>>> Kinds([FromQuery] CatalogPage page, CancellationToken ct) =>
        ReadCatalog("dmr.kind", "", page, null, null, null, ct);

    /// <summary>Mærker. Brug kindId til at vælge en køretøjsart.</summary>
    [HttpGet("makes")]
    public Task<ActionResult<List<CatalogItem>>> Makes([FromQuery] CatalogPage page,
        [FromQuery] string? kindId, CancellationToken ct) =>
        ReadCatalog("dmr.make", """
            AND (@kind IS NULL OR EXISTS (SELECT 1 FROM dmr.kind_make k
                WHERE k.dataset_id = c.dataset_id AND k.kind_id = @kind AND k.make_id = c.id))
            """, page, kindId, null, null, ct);

    /// <summary>Modeller til det valgte mærke og eventuelt køretøjsart.</summary>
    [HttpGet("makes/{makeId}/models")]
    public Task<ActionResult<List<CatalogItem>>> Models(string makeId, [FromQuery] CatalogPage page,
        [FromQuery] string? kindId, CancellationToken ct) =>
        ReadCatalog("dmr.model", """
            AND c.make_id = @make AND (@kind IS NULL OR EXISTS (SELECT 1 FROM dmr.kind_model k
                WHERE k.dataset_id = c.dataset_id AND k.kind_id = @kind AND k.make_id = c.make_id AND k.model_id = c.id))
            """, page, kindId, makeId, null, ct);

    /// <summary>Varianter til den valgte model og eventuelt køretøjsart.</summary>
    [HttpGet("makes/{makeId}/models/{modelId}/variants")]
    public Task<ActionResult<List<CatalogItem>>> Variants(string makeId, string modelId,
        [FromQuery] CatalogPage page, [FromQuery] string? kindId, CancellationToken ct) =>
        ReadCatalog("dmr.variant", """
            AND c.make_id = @make AND c.model_id = @model AND (@kind IS NULL OR EXISTS (SELECT 1 FROM dmr.kind_variant k
                WHERE k.dataset_id = c.dataset_id AND k.kind_id = @kind AND k.make_id = c.make_id
                  AND k.model_id = c.model_id AND k.variant_id = c.id))
            """, page, kindId, makeId, modelId, ct);

    private async Task<ActionResult<List<CatalogItem>>> ReadCatalog(string table, string filter,
        CatalogPage page, string? kindId, string? makeId, string? modelId, CancellationToken ct)
    {
        // table and filter are constant SQL fragments defined by the controller. All input is bound.
        var sql = $"""
            SELECT item.id, item.name, d.source_time, d.scope
            FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id = a.dataset_id
            LEFT JOIN LATERAL (
                SELECT c.id, c.name FROM {table} c
                WHERE c.dataset_id = a.dataset_id {filter}
                  AND (@query IS NULL OR strpos(lower(c.name), lower(@query)) > 0)
                ORDER BY c.name, c.id LIMIT @limit OFFSET @offset
            ) item ON true
            WHERE a.singleton ORDER BY item.name, item.id
            """;
        try
        {
            await using var db = new NpgsqlConnection(_connectionString);
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand(sql, db);
            cmd.Parameters.AddWithValue("query", NpgsqlDbType.Text, (object?)page.Q?.Trim() ?? DBNull.Value);
            cmd.Parameters.AddWithValue("kind", NpgsqlDbType.Text, (object?)kindId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("make", NpgsqlDbType.Text, (object?)makeId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("model", NpgsqlDbType.Text, (object?)modelId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("limit", page.Limit);
            cmd.Parameters.AddWithValue("offset", page.Offset);
            await using var result = await cmd.ExecuteReaderAsync(ct);
            if (!await result.ReadAsync(ct)) return StatusCode(503, "Motorregistret afventer første import.");

            Response.Headers["X-DMR-Source-Time"] = result.GetDateTime(2).ToString("O", CultureInfo.InvariantCulture);
            Response.Headers["X-DMR-Scope"] = result.GetString(3);
            var items = new List<CatalogItem>();
            do
            {
                if (!result.IsDBNull(0)) items.Add(new CatalogItem(result.GetString(0), result.GetString(1)));
            } while (await result.ReadAsync(ct));
            return items;
        }
        catch (PostgresException ex) when (IsMissingSchema(ex))
        {
            return StatusCode(503, "Motorregistret afventer første import.");
        }
        catch (NpgsqlException ex) when (ex.IsTransient)
        {
            return StatusCode(503, "Motorregistrets database kan midlertidigt ikke kontaktes.");
        }
    }

    private static bool IsMissingSchema(PostgresException exception) =>
        exception.SqlState is PostgresErrorCodes.InvalidSchemaName or PostgresErrorCodes.UndefinedTable;
}
