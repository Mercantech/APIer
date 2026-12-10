-- Validate the exact lookup function against a complete active snapshot.
-- Run as the database owner. The result contains no identifiers or XML.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL jit = off;
WITH active AS MATERIALIZED (
    SELECT d.id FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id = a.dataset_id
    WHERE a.singleton AND d.scope = 'full' AND d.projection_version = 3
), sample AS MATERIALIZED (
    SELECT v.plate, v.vin FROM dmr.vehicle v WHERE v.dataset_id = (SELECT id FROM active)
       AND NOT v.ambiguous_latest AND v.plate IS NOT NULL AND v.vin IS NOT NULL
       AND NOT EXISTS (
           SELECT FROM dmr.ambiguous_identifier i WHERE i.dataset_id = v.dataset_id
             AND (i.kind, i.key) IN (('plate', upper(regexp_replace(v.plate, '[[:space:]-]+', '', 'g'))),
                                     ('vin', upper(btrim(v.vin))))
       )
    ORDER BY v.source_ordinal LIMIT 8
), results AS (
    SELECT p.outcome AS plate, n.outcome AS vin, p.payload IS NOT NULL AND p.payload = n.payload AS same
    FROM sample
    CROSS JOIN LATERAL dmr.lookup_vehicle('plate', upper(regexp_replace(sample.plate, '[[:space:]-]+', '', 'g'))) p
    CROSS JOIN LATERAL dmr.lookup_vehicle('vin', upper(btrim(sample.vin))) n
), ambiguous AS (
    SELECT a.kind, a.key FROM (VALUES ('plate'), ('vin')) k(kind)
    CROSS JOIN LATERAL (
        SELECT kind, key FROM dmr.ambiguous_identifier WHERE dataset_id=(SELECT id FROM active)
              AND kind=k.kind ORDER BY key LIMIT 1
    ) a
), report AS (
    SELECT (SELECT count(*) FROM results) AS sampled,
           (SELECT count(*) FROM results WHERE plate='found' AND vin='found' AND same) AS matching,
           (SELECT count(*) FROM ambiguous a CROSS JOIN LATERAL dmr.lookup_vehicle(a.kind,a.key) l
              WHERE l.outcome='ambiguous' AND l.payload IS NULL) AS ambiguous,
           (SELECT outcome='missing' AND payload IS NULL FROM dmr.lookup_vehicle('vin','DMR-VERIFY-NO-VEHICLE')) AS unknown,
           NOT has_table_privilege('dmr_reader', 'dmr.vehicle', 'SELECT')
               AND NOT has_table_privilege('dmr_reader', 'dmr.raw_record', 'SELECT')
               AND has_function_privilege('dmr_reader', 'dmr.lookup_vehicle(text,text)', 'EXECUTE') AS restricted
)
SELECT to_jsonb(report)::text AS lookup_report,
       sampled=8 AND sampled=matching AND ambiguous=2 AND unknown AND restricted AS lookup_pass
FROM report \gset
\echo :lookup_report
\if :lookup_pass
COMMIT;
\else
DO $$ BEGIN RAISE EXCEPTION 'Exact lookup regression detected'; END $$;
\endif
