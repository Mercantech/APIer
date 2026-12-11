using Npgsql;
using NpgsqlTypes;

namespace OpgaverAPI.Services;

public sealed record RecentVehicleLookup(string Kind, string? Make, string? Model, DateTime LookedUpAt);

internal sealed class RecentVehicleLookups(IConfiguration configuration, ILogger logger)
{
    private readonly string? _connectionString = configuration.GetConnectionString("Stats")
        ?? (configuration.GetValue<bool>("MotorregisterOnly") ? null
            : configuration.GetConnectionString("DefaultConnection") ?? configuration["DefaultConnection"]);

    public async Task<List<RecentVehicleLookup>?> ReadAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_connectionString)) return null;

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            await using var db = new NpgsqlConnection(_connectionString);
            await db.OpenAsync(budget.Token);
            await using var cmd = new NpgsqlCommand("""
                SELECT kind, make, model, looked_up_at
                FROM public.dmr_lookup_activity ORDER BY looked_up_at DESC, ordinal DESC LIMIT 10
                """, db);
            await using var rows = await cmd.ExecuteReaderAsync(budget.Token);
            var items = new List<RecentVehicleLookup>();
            while (await rows.ReadAsync(budget.Token))
                items.Add(new(rows.GetString(0), rows.IsDBNull(1) ? null : rows.GetString(1),
                    rows.IsDBNull(2) ? null : rows.GetString(2), rows.GetDateTime(3)));
            return items;
        }
        catch (Exception ex) when (IsActivityUnavailable(ex, ct))
        {
            logger.LogWarning("Seneste køretøjsopslag kunne ikke læses ({Reason}).", ex.GetType().Name);
            return null;
        }
    }

    public async Task RecordAsync(string kind, string? make, string? model, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_connectionString)) return;

        // A short deadline keeps a failure in the activity database out of the vehicle lookup path.
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(TimeSpan.FromSeconds(1));
        try
        {
            await using var db = new NpgsqlConnection(_connectionString);
            await db.OpenAsync(budget.Token);
            // A delayed writer may only replace an older occupant of its slot.
            await using var cmd = new NpgsqlCommand("""
                WITH n AS (SELECT nextval('public.dmr_lookup_activity_seq') AS seq)
                INSERT INTO public.dmr_lookup_activity AS a (slot, ordinal, kind, make, model, looked_up_at)
                SELECT ((seq-1) % 20)::smallint, seq, @kind, @make, @model, clock_timestamp() FROM n
                ON CONFLICT (slot) DO UPDATE SET ordinal = EXCLUDED.ordinal, kind = EXCLUDED.kind,
                    make = EXCLUDED.make, model = EXCLUDED.model, looked_up_at = EXCLUDED.looked_up_at
                WHERE a.ordinal < EXCLUDED.ordinal
                """, db);
            cmd.Parameters.AddWithValue("kind", kind);
            cmd.Parameters.AddWithValue("make", NpgsqlDbType.Text, (object?)make ?? DBNull.Value);
            cmd.Parameters.AddWithValue("model", NpgsqlDbType.Text, (object?)model ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync(budget.Token);
        }
        catch (Exception ex) when (IsActivityUnavailable(ex, ct))
        {
            logger.LogWarning("Et køretøjsopslag kunne ikke føjes til listen ({Reason}).", ex.GetType().Name);
        }
    }

    private static bool IsActivityUnavailable(Exception ex, CancellationToken ct) =>
        ex is NpgsqlException or TimeoutException or ArgumentException or InvalidOperationException
        || (ex is OperationCanceledException && !ct.IsCancellationRequested);
}
