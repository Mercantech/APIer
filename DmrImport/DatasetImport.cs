using System.Globalization;
using System.Reflection;
using Npgsql;
using NpgsqlTypes;

namespace DmrImport;

internal static class DatasetImport
{
    private const int ProjectionVersion = 3;
    private const int SchemaRevision = 5;
    private const string LockPartitionParents = """
        LOCK TABLE ONLY dmr.vehicle, ONLY dmr.raw_record IN ACCESS EXCLUSIVE MODE NOWAIT;
        """;
    private sealed record Active(long Id, string Scope, DateTime SourceTime, long Count, long? Registered, long SampleLimit, int Version);

    internal static async Task Run(NpgsqlConnection db, Stream file, string fileName, DateTime sourceTime,
        string hash, int sampleLimit, CancellationToken ct)
    {
        await Execute(db, "SELECT pg_advisory_lock(181380, 1)", ct);
        await EnsureSchema(db, ct);
        await PruneInactive(db, ct, incompleteOnly: true);
        var scope = sampleLimit > 0 ? "sample" : "full";
        var active = await GetActive(db, ct);
        if (active is not null && (active.SourceTime > sourceTime ||
            active.Scope == "full" && scope == "sample" ||
            active.Scope == "sample" && scope == "sample" && active.SourceTime == sourceTime &&
            sampleLimit < active.SampleLimit))
        {
            Console.WriteLine("Det aktive udtræk har forrang for denne kilde.");
            return;
        }

        await using var find = new NpgsqlCommand(
            "SELECT id FROM dmr.dataset WHERE sha256=@hash AND scope=@scope AND sample_limit=@limit AND projection_version=@version AND record_count>0", db);
        find.Parameters.AddWithValue("version", ProjectionVersion);
        find.Parameters.AddWithValue("hash", hash);
        find.Parameters.AddWithValue("scope", scope);
        find.Parameters.AddWithValue("limit", (long)sampleLimit);
        if (await find.ExecuteScalarAsync(ct) is long existing)
        {
            // A completed candidate and its publication are committed together.
            // Retrying a retired source must never undo a later publication.
            if (active is null)
                await SetActive(db, existing, ct);
            Console.WriteLine($"Udtræk {existing} er allerede importeret.");
            return;
        }
        if (active is { Version: ProjectionVersion } && active.Scope == scope && active.SourceTime == sourceTime &&
            active.SampleLimit == sampleLimit)
            throw new InvalidDataException("En anden fil er allerede godkendt for samme kildetid og omfang.");

        // Release the previous generation before building a third on the same volume.
        // The active data remains readable throughout both transactions.
        await PruneInactive(db, ct);
        // Creating a partition locks its parent until commit. Keep these locks out
        // of the long COPY transaction so catalog clients can keep reading.
        var id = await CreateCandidate(db, fileName, sourceTime, hash, scope, sampleLimit, ct);
        try
        {
            await LoadCandidate(db, file, fileName, sourceTime, sampleLimit, id, active, ct);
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

    private static async Task EnsureSchema(NpgsqlConnection db, CancellationToken ct)
    {
        await using var check = new NpgsqlCommand("SELECT to_regclass('dmr.import_schema') IS NOT NULL", db);
        if (await check.ExecuteScalarAsync(ct) is true)
        {
            check.CommandText = "SELECT max(revision) FROM dmr.import_schema";
            if (await check.ExecuteScalarAsync(ct) is int revision)
            {
                if (revision == SchemaRevision) return;
                if (revision > SchemaRevision)
                    throw new InvalidOperationException("Databasen kræver en nyere importør.");
            }
        }

        // A schema upgrade can alter existing partitions and replace views.
        // Acquire the schema-wide locks only when the revision changes.
        const string lockSchema = """
            DO $ddl$ DECLARE relations text;
            BEGIN
                SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY c.relname)
                  INTO relations
                  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                  WHERE n.nspname='dmr' AND c.relkind IN ('p','r','v') AND NOT c.relispartition;
                IF relations IS NOT NULL THEN
                    EXECUTE 'LOCK TABLE ' || relations || ' IN ACCESS EXCLUSIVE MODE NOWAIT';
                END IF;
            END $ddl$
            """;
        await using var tx = await BeginMetadataChange(db, lockSchema, ct);
        await Execute(db, ReadSql("schema.sql"), ct);
        await Execute(db, ReadSql("technical.sql"), ct);
        await Execute(db, $"INSERT INTO dmr.import_schema(revision) VALUES ({SchemaRevision})", ct);
        await tx.CommitAsync(ct);
    }

    private static async Task LoadCandidate(NpgsqlConnection db, Stream file, string fileName, DateTime sourceTime, int sampleLimit,
        long id, Active? active, CancellationToken ct)
    {
        await using var tx = await db.BeginTransactionAsync(ct);
        await Execute(db, """
            CREATE TEMP TABLE dmr_stage (
                ordinal bigint, vehicle_id text, kind_id text, kind_name text, make_id text,
                make_name text, model_id text, model_name text, variant_id text, variant_name text,
                plate text, vin text, model_year integer, status text, status_time timestamptz,
                vehicle_status_time timestamptz, fingerprint bytea
            ) ON COMMIT DROP
            """, ct);

        var count = CopyObservations(db, ArchiveReader.Read(file, fileName, sampleLimit, DmrVehicle.Read, ct), ct);
        if (count == 0)
            throw new InvalidDataException("XML-filen indeholder ingen køretøjsposter.");
        var minimumRatio = decimal.Parse(Environment.GetEnvironmentVariable("DMR_MIN_FULL_RATIO") ?? "0.9",
            NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture);
        if (minimumRatio is < 0 or > 1)
            throw new ArgumentException("DMR_MIN_FULL_RATIO skal være mellem 0 og 1.");
        if (active is { Scope: "full" } && count < active.Count * minimumRatio)
            throw new InvalidDataException("For få kildeposter i forhold til seneste fulde import og DMR_MIN_FULL_RATIO.");

        Console.WriteLine($"Normaliserer {count:N0} kildeposter.");
        await using var materialize = new NpgsqlCommand(ReadSql("materialize.sql"), db) { CommandTimeout = 0 };
        materialize.Parameters.AddWithValue("dataset_id", id);
        materialize.Parameters.AddWithValue("source_time", sourceTime);
        await materialize.ExecuteNonQueryAsync(ct);

        // ON COMMIT DROP releases staging files before we store payloads. Until
        // publication this committed candidate is invisible to active readers.
        await tx.CommitAsync(ct);
        await using var publish = await db.BeginTransactionAsync(ct);
        var ordinals = new List<long>();
        long registered = 0;
        await using (var select = new NpgsqlCommand(
            "SELECT source_ordinal, ambiguous_latest FROM dmr.vehicle WHERE dataset_id=@id ORDER BY source_ordinal", db))
        {
            select.Parameters.AddWithValue("id", id);
            select.CommandTimeout = 0;
            await using var reader = await select.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                registered++;
                if (!reader.GetBoolean(1)) ordinals.Add(reader.GetInt64(0));
            }
        }
        if (active is { Scope: "full", Registered: long previous } && registered < previous * minimumRatio)
            throw new InvalidDataException("Antallet af registrerede køretøjer er faldet under DMR_MIN_FULL_RATIO.");
        Console.WriteLine($"Indlæser tekniske oplysninger for {ordinals.Count:N0} entydige af {registered:N0} registrerede køretøjer.");
        file.Position = 0;
        CopyPayloads(db, file, fileName, sampleLimit, id, ordinals, ct);

        await using var check = new NpgsqlCommand("""
            SELECT EXISTS (SELECT FROM dmr.model WHERE dataset_id=@id)
                AND EXISTS (SELECT FROM dmr.vehicle WHERE dataset_id=@id)
            """, db);
        check.Parameters.AddWithValue("id", id);
        if (await check.ExecuteScalarAsync(ct) is not true)
            throw new InvalidDataException("Kandidaten mangler køretøjer eller modeller med gyldige katalogrelationer.");

        await Execute(db, $"ANALYZE dmr.vehicle_s{id}", ct);
        await using var finish = new NpgsqlCommand("""
            UPDATE dmr.dataset SET record_count=@count, imported_at=clock_timestamp(),
                (ambiguous_plate_count, ambiguous_vin_count) =
                (SELECT count(*) FILTER (WHERE kind='plate'), count(*) FILTER (WHERE kind='vin')
                 FROM dmr.ambiguous_identifier WHERE dataset_id=@id),
                (registered_count, missing_plate_count, missing_vin_count, ambiguous_vehicle_count) =
                (SELECT count(*), count(*) FILTER (WHERE plate IS NULL), count(*) FILTER (WHERE vin IS NULL),
                        count(*) FILTER (WHERE ambiguous_latest)
                 FROM dmr.vehicle WHERE dataset_id=@id)
            WHERE id=@id
            """, db) { CommandTimeout = 0 };
        finish.Parameters.AddWithValue("count", count);
        finish.Parameters.AddWithValue("id", id);
        await finish.ExecuteNonQueryAsync(ct);
        await SetActive(db, id, ct);
        await publish.CommitAsync(ct);
        Console.WriteLine($"Aktiveret udtræk {id}, omfang {(sampleLimit == 0 ? "full" : "sample")}, {count:N0} kildeposter.");
    }

    private static async Task<long> CreateCandidate(NpgsqlConnection db, string fileName, DateTime sourceTime,
        string hash, string scope, int sampleLimit, CancellationToken ct)
    {
        // PostgreSQL creates FK triggers on these five referenced tables.
        // Neither the FK targets nor existing partition leaves need exclusive read locks.
        const string lockCreate = LockPartitionParents + """

            LOCK TABLE ONLY dmr.dataset, ONLY dmr.kind, ONLY dmr.make, ONLY dmr.model, ONLY dmr.variant
                IN SHARE ROW EXCLUSIVE MODE NOWAIT;
            """;
        await using var tx = await BeginMetadataChange(db, lockCreate, ct);
        await using var add = new NpgsqlCommand("""
            INSERT INTO dmr.dataset(source_name,source_time,sha256,scope,sample_limit,projection_version)
            VALUES (@name,@time,@hash,@scope,@limit,@version) RETURNING id
            """, db);
        add.Parameters.AddWithValue("name", fileName);
        add.Parameters.AddWithValue("time", sourceTime);
        add.Parameters.AddWithValue("hash", hash);
        add.Parameters.AddWithValue("scope", scope);
        add.Parameters.AddWithValue("limit", (long)sampleLimit);
        add.Parameters.AddWithValue("version", ProjectionVersion);
        var id = (long)(await add.ExecuteScalarAsync(ct))!;
        await Execute(db, $"""
            CREATE TABLE dmr.vehicle_s{id} PARTITION OF dmr.vehicle FOR VALUES IN ({id});
            CREATE TABLE dmr.raw_record_s{id} PARTITION OF dmr.raw_record FOR VALUES IN ({id});
            """, ct);
        await tx.CommitAsync(ct);
        return id;
    }

    private static long CopyObservations(NpgsqlConnection db, IEnumerable<DmrVehicle> rows, CancellationToken ct)
    {
        long count = 0;
        using var stage = db.BeginBinaryImport(
            "COPY dmr_stage(ordinal,vehicle_id,kind_id,kind_name,make_id,make_name,model_id,model_name,variant_id,variant_name,plate,vin,model_year,status,status_time,vehicle_status_time,fingerprint) FROM STDIN (FORMAT BINARY)");
        stage.Timeout = TimeSpan.FromMinutes(5);
        foreach (var row in rows)
        {
            ct.ThrowIfCancellationRequested();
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
            stage.Write(row.RegistrationTime, NpgsqlDbType.TimestampTz);
            stage.Write(row.VehicleStatusTime, NpgsqlDbType.TimestampTz);
            stage.Write(row.RegisteredFingerprint, NpgsqlDbType.Bytea);
            count++;
            if (count % 131072 == 0)
                Console.WriteLine($"Læst {count:N0} kildeposter.");
        }
        stage.Complete();
        return count;
    }

    private static void CopyPayloads(NpgsqlConnection db, Stream file, string fileName, int sampleLimit,
        long id, List<long> ordinals, CancellationToken ct)
    {
        int next = 0;
        bool Include(long ordinal)
        {
            if (next == ordinals.Count || ordinals[next] != ordinal) return false;
            next++;
            return true;
        }
        var rows = ArchiveReader.Read(file, fileName, sampleLimit, (ordinal, element) =>
            (Ordinal: ordinal, VehicleId: DmrVehicle.Field(element, "KoeretoejIdent"),
             Xml: DmrVehicle.TechnicalXml(element)), ct, Include);
        // Completing each COPY bounds PostgreSQL's immediate FK trigger queue.
        long stored = 0;
        foreach (var batch in rows.Chunk(256))
        {
            using var raw = db.BeginBinaryImport(
                "COPY dmr.raw_record(dataset_id,ordinal,vehicle_id,payload) FROM STDIN (FORMAT BINARY)");
            // A checkpoint can delay the server's acknowledgement of this batch.
            // The supervisor continues to enforce the disk budget while COPY waits.
            raw.Timeout = TimeSpan.FromMinutes(5);
            foreach (var row in batch)
            {
                ct.ThrowIfCancellationRequested();
                raw.StartRow();
                raw.Write(id, NpgsqlDbType.Bigint);
                raw.Write(row.Ordinal, NpgsqlDbType.Bigint);
                WriteText(raw, row.VehicleId);
                raw.Write(row.Xml, NpgsqlDbType.Text);
            }
            raw.Complete();
            stored += batch.Length;
            if (stored % 131072 == 0)
                Console.WriteLine($"Gemt tekniske oplysninger for {stored:N0} af {ordinals.Count:N0} køretøjer.");
        }
        if (next != ordinals.Count)
            throw new InvalidDataException("Manglende XML-poster i anden gennemlæsning.");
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
        await StorageGuard.CheckBeforePublish(ct);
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
            SELECT d.id,d.scope,d.source_time,d.record_count,d.registered_count,d.sample_limit,d.projection_version FROM dmr.dataset d
            JOIN dmr.active_dataset a ON a.dataset_id=d.id
            """, db);
        await using var result = await cmd.ExecuteReaderAsync(ct);
        return await result.ReadAsync(ct)
            ? new Active(result.GetInt64(0), result.GetString(1), result.GetDateTime(2), result.GetInt64(3),
                result.IsDBNull(4) ? null : result.GetInt64(4), result.GetInt64(5), result.GetInt16(6))
            : null;
    }

    private static async Task PruneInactive(NpgsqlConnection db, CancellationToken ct, bool incompleteOnly = false)
    {
        var oldIds = new List<long>();
        await using (var find = new NpgsqlCommand("""
            SELECT id FROM dmr.dataset
            WHERE NOT EXISTS (SELECT FROM dmr.active_dataset a WHERE a.dataset_id=dmr.dataset.id)
              AND (NOT @incomplete_only OR record_count=0)
            """, db))
        {
            find.Parameters.AddWithValue("incomplete_only", incompleteOnly);
            await using var reader = await find.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) oldIds.Add(reader.GetInt64(0));
        }

        foreach (var old in oldIds)
        {
            // Release parent-table locks before cascading through the inactive
            // catalog. A failed cleanup resumes against the same candidate.
            // DROP needs the parents and only these retired leaves. An interrupted
            // cleanup may already have dropped both leaves before deleting metadata.
            var lockDrop = LockPartitionParents + $"""

                DO $ddl$
                BEGIN
                    IF to_regclass('dmr.vehicle_s{old}') IS NOT NULL THEN
                        LOCK TABLE ONLY dmr.vehicle_s{old} IN ACCESS EXCLUSIVE MODE NOWAIT;
                    END IF;
                    IF to_regclass('dmr.raw_record_s{old}') IS NOT NULL THEN
                        LOCK TABLE ONLY dmr.raw_record_s{old} IN ACCESS EXCLUSIVE MODE NOWAIT;
                    END IF;
                END $ddl$;
                """;
            await using (var tx = await BeginMetadataChange(db, lockDrop, ct))
            {
                await Execute(db, $"DROP TABLE IF EXISTS dmr.vehicle_s{old}, dmr.raw_record_s{old}", ct);
                await tx.CommitAsync(ct);
            }
            await Execute(db, $"DELETE FROM dmr.dataset WHERE id={old}", ct);
        }
    }

    private static async Task<NpgsqlTransaction> BeginMetadataChange(NpgsqlConnection db, string lockTables,
        CancellationToken ct)
    {
        // Partition DDL otherwise locks multiple parents/FK targets in an order
        // that can deadlock a concurrent vehicle + XML lookup. Acquire all of
        // these short DDL locks without waiting, or roll back and let readers
        // finish. Never hold them while loading records or pruning catalog rows.
        var started = System.Diagnostics.Stopwatch.StartNew();
        while (true)
        {
            var tx = await db.BeginTransactionAsync(ct);
            try
            {
                await Execute(db, lockTables, ct);
                return tx;
            }
            catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.LockNotAvailable &&
                started.Elapsed < TimeSpan.FromSeconds(20))
            {
                await tx.DisposeAsync();
                await Task.Delay(Random.Shared.Next(40, 150), ct);
            }
            catch
            {
                await tx.DisposeAsync();
                throw;
            }
        }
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
