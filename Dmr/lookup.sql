CREATE OR REPLACE FUNCTION dmr.lookup_vehicle(identifier_kind text, identifier_key text)
RETURNS TABLE(outcome text, source_time timestamptz, make text, model text, variant text, payload text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, dmr
AS $lookup$
    WITH active AS MATERIALIZED (
        SELECT d.id, d.source_time FROM dmr.active_dataset a
        JOIN dmr.dataset d ON d.id = a.dataset_id
        WHERE a.singleton AND d.scope = 'full' AND d.projection_version = 3 AND d.record_count > 0
    ), matches AS MATERIALIZED (
        (SELECT v.* FROM dmr.vehicle v WHERE identifier_kind = 'plate'
         AND v.dataset_id = (SELECT id FROM active) AND v.plate IS NOT NULL
         AND upper(regexp_replace(v.plate, '[[:space:]-]+', '', 'g')) = identifier_key LIMIT 2)
        UNION ALL
        (SELECT v.* FROM dmr.vehicle v WHERE identifier_kind = 'vin'
         AND v.dataset_id = (SELECT id FROM active) AND v.vin IS NOT NULL
         AND upper(btrim(v.vin)) = identifier_key LIMIT 2)
    ), result AS (
        SELECT a.id, a.source_time, CASE
            WHEN a.id IS NULL THEN 'unavailable'
            WHEN EXISTS (SELECT FROM dmr.ambiguous_identifier i WHERE i.dataset_id = a.id
                         AND i.kind = identifier_kind AND i.key = identifier_key)
                 OR (SELECT count(*) FROM matches) > 1 OR coalesce(v.ambiguous_latest, false) THEN 'ambiguous'
            WHEN v.vehicle_id IS NULL OR v.status IS DISTINCT FROM 'Registreret' THEN 'missing'
            WHEN r.payload IS NULL THEN 'unavailable'
            ELSE 'found' END AS outcome,
            mk.name AS make, mo.name AS model, va.name AS variant, r.payload
        FROM (VALUES (1)) seed(n)
        LEFT JOIN active a ON true
        LEFT JOIN LATERAL (SELECT * FROM matches LIMIT 1) v ON true
        LEFT JOIN dmr.raw_record r ON r.dataset_id = a.id AND r.ordinal = v.source_ordinal AND r.vehicle_id = v.vehicle_id
        LEFT JOIN dmr.make mk ON mk.dataset_id = a.id AND mk.id = v.make_id
        LEFT JOIN dmr.model mo ON mo.dataset_id = a.id AND mo.make_id = v.make_id AND mo.id = v.model_id
        LEFT JOIN dmr.variant va ON va.dataset_id = a.id AND va.make_id = v.make_id AND va.model_id = v.model_id AND va.id = v.variant_id
    )
    SELECT outcome, source_time, CASE WHEN outcome = 'found' THEN make END,
        CASE WHEN outcome = 'found' THEN model END, CASE WHEN outcome = 'found' THEN variant END,
        CASE WHEN outcome = 'found' THEN payload END FROM result;
$lookup$;

REVOKE ALL ON FUNCTION dmr.lookup_vehicle(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dmr.lookup_vehicle(text, text) TO dmr_reader;
