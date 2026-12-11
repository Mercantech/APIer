using Npgsql;

namespace OpgaverAPI.Services;

public sealed class EndpointStatsService(IConfiguration configuration, EndpointDataSource endpoints) : IEndpointStatsService
{
    private readonly string _connectionString = configuration.GetConnectionString("Stats")
        ?? configuration.GetConnectionString("DefaultConnection")
        ?? configuration["DefaultConnection"]
        ?? throw new InvalidOperationException("Statistikdatabasens forbindelse mangler.");
    private readonly Lazy<EndpointStatRoutes> _routes = new(() => new EndpointStatRoutes(endpoints));
    private readonly SemaphoreSlim _flushLock = new(1, 1);
    private readonly object _pendingLock = new();
    private Dictionary<StatRoute, Counter> _pending = [];

    private readonly record struct Counter(long Calls, DateTime LastCalledAt);

    public static string NormalizePath(string path) => "/" + path.Trim().Trim('/');

    public void Track(string method, string path)
    {
        lock (_pendingLock)
        {
            var route = new StatRoute(method, path);
            _pending.TryGetValue(route, out var current);
            _pending[route] = new Counter(current.Calls + 1, DateTime.UtcNow);
        }
    }

    public async Task FlushAsync(CancellationToken ct = default)
    {
        await _flushLock.WaitAsync(ct);
        try
        {
            Dictionary<StatRoute, Counter> batch;
            lock (_pendingLock)
            {
                if (_pending.Count == 0) return;
                batch = _pending;
                _pending = [];
            }

            try
            {
                await using var db = new NpgsqlConnection(_connectionString);
                await db.OpenAsync(ct);
                // One atomic statement, with a consistent row order across replicas.
                await using var cmd = new NpgsqlCommand("""
                    INSERT INTO "EndpointCallStats" ("Id", "Method", "Path", "CallCount", "LastCalledAt", "UpdatedAt")
                    SELECT gen_random_uuid()::text, method, path, calls, last_at, now()
                    FROM unnest(@methods, @paths, @calls, @dates) AS batch(method, path, calls, last_at)
                    ORDER BY method, path
                    ON CONFLICT ("Method", "Path") DO UPDATE SET
                        "CallCount" = "EndpointCallStats"."CallCount" + EXCLUDED."CallCount",
                        "LastCalledAt" = greatest("EndpointCallStats"."LastCalledAt", EXCLUDED."LastCalledAt"),
                        "UpdatedAt" = now()
                    """, db);
                cmd.Parameters.AddWithValue("methods", batch.Keys.Select(r => r.Method).ToArray());
                cmd.Parameters.AddWithValue("paths", batch.Keys.Select(r => r.Path).ToArray());
                cmd.Parameters.AddWithValue("calls", batch.Values.Select(c => c.Calls).ToArray());
                cmd.Parameters.AddWithValue("dates", batch.Values.Select(c => c.LastCalledAt).ToArray());
                await cmd.ExecuteNonQueryAsync(ct);
            }
            catch
            {
                lock (_pendingLock)
                {
                    foreach (var (route, failed) in batch)
                    {
                        _pending.TryGetValue(route, out var current);
                        _pending[route] = new Counter(current.Calls + failed.Calls,
                            current.LastCalledAt > failed.LastCalledAt ? current.LastCalledAt : failed.LastCalledAt);
                    }
                }
                throw;
            }
        }
        finally
        {
            _flushLock.Release();
        }
    }

    public async Task<IReadOnlyList<EndpointStatRow>> ReadSnapshotAsync(CancellationToken ct)
    {
        await FlushAsync(ct);
        var routes = _routes.Value;
        var rows = routes.All.ToDictionary(r => r, r => new EndpointStatRow(r.Method, r.Path, 0, null));
        await using var db = new NpgsqlConnection(_connectionString);
        await db.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT "Method", "Path", "CallCount", "LastCalledAt" FROM "EndpointCallStats"
            """, db);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var route = routes.Resolve(reader.GetString(0), reader.GetString(1));
            if (route == null) continue;
            var row = rows[route];
            DateTime? last = reader.IsDBNull(3) ? null : reader.GetDateTime(3);
            rows[route] = row with
            {
                Calls = row.Calls + reader.GetInt64(2),
                LastCalledAt = row.LastCalledAt == null || last > row.LastCalledAt ? last : row.LastCalledAt
            };
        }
        return rows.Values.OrderByDescending(r => r.Calls).ThenBy(r => r.Path, StringComparer.OrdinalIgnoreCase)
            .ThenBy(r => r.Method, StringComparer.Ordinal).ToList();
    }
}
