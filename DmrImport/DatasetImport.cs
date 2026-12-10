using System.Globalization;
using System.Reflection;
using Npgsql;
using NpgsqlTypes;

namespace DmrImport;

internal static class DatasetImport
{
    private sealed record Active(long Id, string Scope, DateTime SourceTime, long Count);

    internal static async Task Run(NpgsqlConnection db, Stream file, string fileName, DateTime sourceTime,
        string hash, int sampleLimit, CancellationToken ct)
    {
        await Execute(db, "SELECT pg_advisory_lock(181380, 1)", ct);
        await Execute(db, ReadSql("schema.sql"), ct);
        await Execute(db, ReadSql("technical.sql"), ct);
        var scope = sampleLimit > 0 ? "sample" : "full";
        var active = await GetActive(db, ct);
        if (active is { Scope: "full" } && scope == "sample" ||
            active?.Scope == scope && active.SourceTime > sourceTime)
        {
            Console.WriteLine("Det aktive udtræk har forrang for denne kilde.");
            return;
        }

        await using var find = new NpgsqlCommand(
            "SELECT id FROM dmr.dataset WHERE sha256=@hash AND scope=@scope AND sample_limit=@limit AND record_count>0", db);
        find.Parameters.AddWithValue("hash", hash);
        find.Parameters.AddWithValue("scope", scope);
        find.Parameters.AddWithValue("limit", (long)sampleLimit);
        if (await find.ExecuteScalarAsync(ct) is long existing)
        {
            if (active?.Id != existing)
                await SetActive(db, existing, ct);
            Console.WriteLine($"Udtræk {existing} er allerede importeret.");
            return;
        }

        // Release the previous generation before building a third on the same volume.
        // The active data remains readable throughout both transactions.
        await PruneInactive(db, ct);
        // Creating a partition locks its parent until commit. Keep these locks out
        // of the long COPY transaction so catalog clients can keep reading.
        var id = await CreateCandidate(db, fileName, sourceTime, hash, scope, sampleLimit, ct);
        try
        {
            await LoadCandidate(db, file, fileName, sampleLimit, id, active, ct);
        }
        catch
        {
            // Aborted COPYs can leave big empty partitions. Free their disk
            // immediately, including when the download supervisor sends SIGTERM.
            if (db.State == System.Data.ConnectionState.Open)
                await PruneInactive(db, CancellationToken.None);
            throw;
        }
    }

    private static async Task LoadCandidate(NpgsqlConnection db, Stream file, string fileName, int sampleLimit,
        long id, Active? active, CancellationToken ct)
    {
        await using var tx = await db.BeginTransactionAsync(ct);
        await Execute(db, """
            CREATE TEMP TABLE dmr_stage (
                ordinal bigint, vehicle_id text, kind_id text, kind_name text, make_id text,
                make_name text, model_id text, model_name text, variant_id text, variant_name text,
                plate text, vin text, model_year integer, status text, status_date text
            ) ON COMMIT DROP
            """, ct);

        var count = CopyRows(db, ArchiveReader.Read(file, fileName, sampleLimit), id, ct);
        if (count == 0)
            throw new InvalidDataException("XML-filen indeholder ingen køretøjsposter.");
        if (active is { Scope: "full" })
        {
            var minimumRatio = decimal.Parse(Environment.GetEnvironmentVariable("DMR_MIN_FULL_RATIO") ?? "0.9",
                NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture);
            if (minimumRatio is < 0 or > 1)
                throw new ArgumentException("DMR_MIN_FULL_RATIO skal være mellem 0 og 1.");
            if (count < active.Count * minimumRatio)
                throw new InvalidDataException("For få kildeposter i forhold til seneste fulde import og DMR_MIN_FULL_RATIO.");
        }

        Console.WriteLine($"Normaliserer {count:N0} kildeposter.");
        await using var materialize = new NpgsqlCommand(ReadSql("materialize.sql"), db) { CommandTimeout = 0 };
        materialize.Parameters.AddWithValue("dataset_id", id);
        await materialize.ExecuteNonQueryAsync(ct);

        await using var check = new NpgsqlCommand("""
            SELECT EXISTS (SELECT FROM dmr.model WHERE dataset_id=@id)
                AND EXISTS (SELECT FROM dmr.vehicle WHERE dataset_id=@id)
            """, db);
        check.Parameters.AddWithValue("id", id);
        if (await check.ExecuteScalarAsync(ct) is not true)
            throw new InvalidDataException("Kandidaten mangler køretøjer eller modeller med gyldige katalogrelationer.");

        await Execute(db, $"ANALYZE dmr.vehicle_s{id}", ct);
        await using var finish = new NpgsqlCommand("UPDATE dmr.dataset SET record_count=@count, imported_at=clock_timestamp() WHERE id=@id", db);
        finish.Parameters.AddWithValue("count", count);
        finish.Parameters.AddWithValue("id", id);
        await finish.ExecuteNonQueryAsync(ct);
        await SetActive(db, id, ct);
        await tx.CommitAsync(ct);
        Console.WriteLine($"Aktiveret udtræk {id}, omfang {(sampleLimit == 0 ? "full" : "sample")}, {count:N0} kildeposter.");
    }

    private static async Task<long> CreateCandidate(NpgsqlConnection db, string fileName, DateTime sourceTime,
        string hash, string scope, int sampleLimit, CancellationToken ct)
    {
        await using var tx = await db.BeginTransactionAsync(ct);
        await using var add = new NpgsqlCommand("""
            INSERT INTO dmr.dataset(source_name,source_time,sha256,scope,sample_limit)
            VALUES (@name,@time,@hash,@scope,@limit) RETURNING id
            """, db);
        add.Parameters.AddWithValue("name", fileName);
        add.Parameters.AddWithValue("time", sourceTime);
        add.Parameters.AddWithValue("hash", hash);
        add.Parameters.AddWithValue("scope", scope);
        add.Parameters.AddWithValue("limit", (long)sampleLimit);
        var id = (long)(await add.ExecuteScalarAsync(ct))!;
        await Execute(db, $"""
            CREATE TABLE dmr.raw_record_s{id} PARTITION OF dmr.raw_record FOR VALUES IN ({id});
            CREATE TABLE dmr.vehicle_s{id} PARTITION OF dmr.vehicle FOR VALUES IN ({id});
            """, ct);
        await tx.CommitAsync(ct);
        return id;
    }

    private static long CopyRows(NpgsqlConnection db, IEnumerable<DmrVehicle> rows, long id, CancellationToken ct)
    {
        long count = 0;
        // A bounded batch lets both COPY streams share one transaction and connection.
        foreach (var batch in rows.Chunk(256))
        {
            ct.ThrowIfCancellationRequested();
            using (var raw = db.BeginBinaryImport(
                "COPY dmr.raw_record(dataset_id,ordinal,vehicle_id,payload) FROM STDIN (FORMAT BINARY)"))
            {
                foreach (var row in batch)
                {
                    raw.StartRow();
                    raw.Write(id, NpgsqlDbType.Bigint);
                    raw.Write(row.Ordinal, NpgsqlDbType.Bigint);
                    WriteText(raw, row.VehicleId);
                    raw.Write(row.SourceXml, NpgsqlDbType.Text);
                }
                raw.Complete();
            }
            using (var stage = db.BeginBinaryImport(
                "COPY dmr_stage(ordinal,vehicle_id,kind_id,kind_name,make_id,make_name,model_id,model_name,variant_id,variant_name,plate,vin,model_year,status,status_date) FROM STDIN (FORMAT BINARY)"))
            {
                foreach (var row in batch)
                {
                    stage.StartRow();
                    stage.Write(row.Ordinal, NpgsqlDbType.Bigint);
                    WriteText(stage, row.VehicleId);
                    WriteCode(stage, row.Kind);
                    WriteCode(stage, row.Make);
                    WriteCode(stage, row.Model);
                    WriteCode(stage, row.Variant);
                    WriteText(stage, row.Plate);
                    WriteText(stage, row.Vin);
                    if (row.ModelYear.HasValue) stage.Write(row.ModelYear.Value, NpgsqlDbType.Integer);
                    else stage.WriteNull();
                    WriteText(stage, row.Status);
                    WriteText(stage, row.StatusDate);
                }
                stage.Complete();
            }
            count += batch.Length;
            if (count % 131072 == 0)
                Console.WriteLine($"Indlæst {count:N0} kildeposter.");
        }
        return count;
    }

    private static void WriteText(NpgsqlBinaryImporter output, string? value)
    {
        if (value is null) output.WriteNull();
        else output.Write(value, NpgsqlDbType.Text);
    }

    private static void WriteCode(NpgsqlBinaryImporter output, CatalogCode code)
    {
        WriteText(output, code.Id);
        WriteText(output, code.Name);
    }

    private static async Task SetActive(NpgsqlConnection db, long id, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            INSERT INTO dmr.active_dataset(singleton,dataset_id) VALUES (true,@id)
            ON CONFLICT (singleton) DO UPDATE SET dataset_id=EXCLUDED.dataset_id
            """, db);
        command.Parameters.AddWithValue("id", id);
        await command.ExecuteNonQueryAsync(ct);
    }

    private static async Task<Active?> GetActive(NpgsqlConnection db, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT d.id,d.scope,d.source_time,d.record_count FROM dmr.dataset d
            JOIN dmr.active_dataset a ON a.dataset_id=d.id
            """, db);
        await using var result = await cmd.ExecuteReaderAsync(ct);
        return await result.ReadAsync(ct)
            ? new Active(result.GetInt64(0), result.GetString(1), result.GetDateTime(2), result.GetInt64(3))
            : null;
    }

    private static async Task PruneInactive(NpgsqlConnection db, CancellationToken ct)
    {
        await using var tx = await db.BeginTransactionAsync(ct);
        var oldIds = new List<long>();
        await using (var find = new NpgsqlCommand("""
            SELECT id FROM dmr.dataset
            WHERE NOT EXISTS (SELECT FROM dmr.active_dataset a WHERE a.dataset_id=dmr.dataset.id)
            """, db))
        await using (var reader = await find.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) oldIds.Add(reader.GetInt64(0));

        foreach (var old in oldIds)
        {
            await Execute(db, $"""
                DROP TABLE dmr.vehicle_s{old};
                DROP TABLE dmr.raw_record_s{old};
                DELETE FROM dmr.dataset WHERE id={old}
                """, ct);
        }
        await tx.CommitAsync(ct);
    }

    private static async Task Execute(NpgsqlConnection db, string sql, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(sql, db) { CommandTimeout = 0 };
        await command.ExecuteNonQueryAsync(ct);
    }

    private static string ReadSql(string name)
    {
        using var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
            ?? throw new InvalidOperationException($"SQL-ressource mangler: {name}");
        using var reader = new StreamReader(resource);
        return reader.ReadToEnd();
    }
}
