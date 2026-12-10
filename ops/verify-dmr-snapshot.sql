-- Run with psql -X -f ops/verify-dmr-snapshot.sql as an internal read-only verifier.
-- Optional: -v expected_id=2 makes the probe fail if another snapshot is active.
\set ON_ERROR_STOP on
\set VERBOSITY terse
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '90s';
SET LOCAL lock_timeout = '3s';

SELECT d.id, d.scope, d.source_time, d.record_count, d.registered_count, d.projection_version,
       EXISTS (SELECT FROM information_schema.columns WHERE table_schema='dmr'
               AND table_name='fuel' AND column_name='engine_ordinal') AS fuel_parent_available
FROM dmr.dataset d JOIN dmr.active_dataset a ON a.dataset_id=d.id
WHERE d.projection_version IN (2,3) AND d.record_count>0
\gset snapshot_

\if :{?expected_id}
SELECT :snapshot_id = :'expected_id'::bigint AS expected_snapshot \gset
\if :expected_snapshot
\else
DO $$ BEGIN RAISE EXCEPTION 'Unexpected active snapshot'; END $$;
\endif
\endif

SELECT :snapshot_id AS dataset_id, :snapshot_projection_version AS projection_version,
       :'snapshot_scope' AS scope, :'snapshot_source_time' AS source_time,
       :snapshot_record_count::bigint AS source_records, :snapshot_registered_count::bigint AS registered,
       (SELECT count(*) FROM dmr.make WHERE dataset_id=:snapshot_id) AS makes,
       (SELECT count(*) FROM dmr.model WHERE dataset_id=:snapshot_id) AS models,
       (SELECT count(*) FROM dmr.variant WHERE dataset_id=:snapshot_id) AS variants;

-- Seek to the start of each of 64 equally sized source ranges. Take at most
-- four unambiguous rows with both identifiers per range, without random sorts
-- or scans of the full XML table. This is a deterministic check, not a census.
WITH selected AS MATERIALIZED (
    SELECT i AS bucket, v.*
    FROM generate_series(0,63) AS i
    CROSS JOIN LATERAL (
        SELECT vehicle_id, source_ordinal, plate, vin, status
        FROM dmr.vehicle v
        WHERE dataset_id=:snapshot_id
          AND source_ordinal > i * :snapshot_record_count::bigint / 64
          AND source_ordinal <= (i+1) * :snapshot_record_count::bigint / 64
          AND plate IS NOT NULL AND vin IS NOT NULL AND NOT ambiguous_latest
          AND NOT EXISTS (SELECT FROM dmr.ambiguous_identifier a WHERE a.dataset_id=:snapshot_id
                          AND a.kind='plate' AND a.key=upper(regexp_replace(v.plate,'[[:space:]-]+','','g')))
          AND NOT EXISTS (SELECT FROM dmr.ambiguous_identifier a WHERE a.dataset_id=:snapshot_id
                          AND a.kind='vin' AND a.key=upper(btrim(v.vin)))
        ORDER BY source_ordinal LIMIT 4
    ) v
), documents AS MATERIALIZED (
    SELECT s.*, r.vehicle_id AS xml_vehicle_id, XMLPARSE(DOCUMENT r.payload) AS doc
    FROM selected s LEFT JOIN LATERAL (
        SELECT vehicle_id,payload FROM dmr.raw_record
        WHERE dataset_id=:snapshot_id AND ordinal=s.source_ordinal LIMIT 1
    ) r ON true
), identifiers AS MATERIALIZED (
    SELECT d.*, x.source_id, x.source_status, x.source_plate, x.source_vin
    FROM documents d LEFT JOIN LATERAL XMLTABLE(
        XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d), '/d:Statistik' PASSING d.doc
        COLUMNS source_id text PATH 'd:KoeretoejIdent',
                source_status text PATH 'd:KoeretoejRegistreringStatus',
                source_plate text PATH 'd:RegistreringNummerNummer',
                source_vin text PATH 'd:KoeretoejOplysningGrundStruktur/d:KoeretoejOplysningStelNummer'
    ) x ON true
), lookups AS MATERIALIZED (
    SELECT d.*,
        (SELECT count(*)=1 AND bool_and(v.vehicle_id=d.vehicle_id) FROM (
             SELECT vehicle_id FROM dmr.vehicle
             WHERE dataset_id=:snapshot_id AND plate IS NOT NULL
               AND upper(regexp_replace(plate,'[[:space:]-]+','','g'))
                   = upper(regexp_replace(d.source_plate,'[[:space:]-]+','','g')) LIMIT 2
         ) v) AS plate_matches,
        (SELECT count(*)=1 AND bool_and(v.vehicle_id=d.vehicle_id) FROM (
             SELECT vehicle_id FROM dmr.vehicle
             WHERE dataset_id=:snapshot_id AND vin IS NOT NULL AND upper(btrim(vin))=upper(btrim(d.source_vin))
             LIMIT 2
         ) v) AS vin_matches
    FROM identifiers d
), source_engines AS MATERIALIZED (
    SELECT d.source_ordinal, e.engine_ordinal, e.cylinders, e.motor
    FROM documents d CROSS JOIN LATERAL XMLTABLE(
        XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
        '/d:Statistik/d:KoeretoejOplysningGrundStruktur/d:KoeretoejMotorStruktur' PASSING d.doc
        COLUMNS engine_ordinal FOR ORDINALITY, cylinders integer PATH 'd:KoeretoejMotorCylinderAntal',
                motor xml PATH '.'
    ) e
), source_fuels AS MATERIALIZED (
    -- Read children within each motor, independently of the view's ancestor lookup.
    SELECT e.source_ordinal, e.engine_ordinal,
           row_number() OVER (PARTITION BY e.source_ordinal ORDER BY e.engine_ordinal,f.local_ordinal) AS fuel_ordinal,
           f.code, f.name
    FROM source_engines e CROSS JOIN LATERAL XMLTABLE(
        XMLNAMESPACES ('http://skat.dk/dmr/2007/05/31/' AS d),
        '/d:KoeretoejMotorStruktur/d:KoeretoejDrivmiddelSamlingStruktur/d:KoeretoejDrivmiddelSamling/d:DrivmiddelStruktur'
        PASSING e.motor COLUMNS local_ordinal FOR ORDINALITY,
                code text PATH 'd:DrivkraftTypeStruktur/d:DrivkraftTypeNummer',
                name text PATH 'd:DrivkraftTypeStruktur/d:DrivkraftTypeNavn'
    ) f
), stored_engines AS MATERIALIZED (
    SELECT d.source_ordinal, o.engine_ordinal, o.cylinders
    FROM selected d CROSS JOIN LATERAL (
        SELECT engine_ordinal,cylinders FROM dmr.engine
        WHERE dataset_id=:snapshot_id AND source_ordinal=d.source_ordinal OFFSET 0
    ) o
), stored_fuels AS MATERIALIZED (
    SELECT d.source_ordinal,o.*
    FROM selected d CROSS JOIN LATERAL (
        SELECT f.fuel_ordinal, f.fuel_code, f.fuel_name,
\if :snapshot_fuel_parent_available
               f.engine_ordinal
\else
               NULL::integer AS engine_ordinal
\endif
        FROM dmr.fuel f WHERE f.dataset_id=:snapshot_id AND f.source_ordinal=d.source_ordinal OFFSET 0
    ) o
), engine_errors AS (
    SELECT count(*) AS errors FROM source_engines x FULL JOIN stored_engines y USING(source_ordinal,engine_ordinal)
    WHERE x.engine_ordinal IS NULL OR y.engine_ordinal IS NULL OR x.cylinders IS DISTINCT FROM y.cylinders
), fuel_errors AS (
    SELECT count(*) AS errors FROM source_fuels x FULL JOIN stored_fuels y USING(source_ordinal,fuel_ordinal)
    WHERE x.fuel_ordinal IS NULL OR y.fuel_ordinal IS NULL
       OR x.code IS DISTINCT FROM y.fuel_code OR x.name IS DISTINCT FROM y.fuel_name
       OR (:'snapshot_fuel_parent_available'::boolean AND x.engine_ordinal IS DISTINCT FROM y.engine_ordinal)
), totals AS (
    SELECT count(*) AS checked_vehicles, count(DISTINCT bucket) AS checked_ranges,
           count(*) FILTER (WHERE xml_vehicle_id IS DISTINCT FROM vehicle_id OR btrim(source_id) IS DISTINCT FROM vehicle_id
                   OR btrim(source_vin) IS DISTINCT FROM vin OR btrim(source_plate) IS DISTINCT FROM plate
                   OR btrim(source_status) IS DISTINCT FROM 'Registreret' OR status IS DISTINCT FROM 'Registreret') AS source_errors,
           count(*) FILTER (WHERE plate_matches IS DISTINCT FROM true) AS plate_errors,
           count(*) FILTER (WHERE vin_matches IS DISTINCT FROM true) AS vin_errors,
           count(*) FILTER (WHERE length(vin) <> 17) AS shorter_or_longer_vins
    FROM lookups
), report AS (
    SELECT t.*, (SELECT count(*) FROM source_engines) AS engine_rows,
           (SELECT count(*) FROM (SELECT 1 FROM source_engines GROUP BY source_ordinal HAVING count(*)>1) g) AS vehicles_with_multiple_engines,
           (SELECT count(*) FROM source_fuels) AS fuel_rows,
           (SELECT count(*) FROM (SELECT 1 FROM source_fuels GROUP BY source_ordinal HAVING count(*)>1) g) AS vehicles_with_multiple_fuels,
           :'snapshot_fuel_parent_available'::boolean AS checked_fuel_parent,
           e.errors AS engine_errors, f.errors AS fuel_errors
    FROM totals t CROSS JOIN engine_errors e CROSS JOIN fuel_errors f
)
SELECT to_jsonb(r)::text AS probe_report,
       checked_vehicles > 0 AND source_errors=0 AND plate_errors=0 AND vin_errors=0
           AND engine_errors=0 AND fuel_errors=0
           AND (:'snapshot_scope' <> 'full' OR checked_fuel_parent) AS probe_ok
FROM report r \gset
\echo :probe_report
\if :probe_ok
COMMIT;
\else
DO $$ BEGIN RAISE EXCEPTION 'Aggregate DMR snapshot checks failed'; END $$;
\endif
