using System.ComponentModel.DataAnnotations;
using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using NpgsqlTypes;

namespace OpgaverAPI.Controllers;

/// <summary>Mærker, modeller og varianter fra det aktive udtræk af Motorregistret.</summary>
[ApiController]
[Route("api/v1/motorregister")]
public sealed class MotorregisterController(IConfiguration configuration) : ControllerBase
{
    private readonly string _connectionString = configuration.GetConnectionString("Dmr")
        ?? configuration.GetConnectionString("DefaultConnection")
        ?? configuration["DefaultConnection"]
        ?? throw new InvalidOperationException("DMR mangler en PostgreSQL-forbindelse.");

    public sealed record CatalogItem(string Id, string Name);

    public sealed record DatasetInfo(bool Ready, string? Scope = null, string? SourceName = null,
        DateTime? SourceTime = null, DateTime? ImportedAt = null, long RecordCount = 0, long? SampleLimit = null);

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
