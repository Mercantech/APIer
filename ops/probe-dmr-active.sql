-- Internal liveness probe, one statement and one MVCC snapshot. Only aggregate
-- status leaves PostgreSQL. The bounded candidate list tolerates repeated keys.
WITH active AS MATERIALIZED (
    SELECT d.id, d.source_time, d.scope, d.record_count, d.registered_count
    FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id = a.dataset_id
    WHERE a.singleton AND d.projection_version IN (2,3)
), candidates AS MATERIALIZED (
    SELECT v.vehicle_id, v.source_ordinal,
           upper(regexp_replace(v.plate, '[[:space:]-]+', '', 'g')) AS plate_key,
           upper(btrim(v.vin)) AS vin_key
    FROM dmr.vehicle v
    WHERE v.dataset_id = (SELECT id FROM active) AND NOT v.ambiguous_latest
      AND v.plate IS NOT NULL AND v.vin IS NOT NULL
    ORDER BY v.source_ordinal
    LIMIT 32
)
SELECT json_build_object(
    'source', a.source_time, 'scope', a.scope, 'rows', a.record_count,
    'registered', a.registered_count,
    'same_record', EXISTS (
        SELECT FROM candidates c
        WHERE NOT EXISTS (
            SELECT FROM dmr.ambiguous_identifier i WHERE i.dataset_id = a.id
            AND (i.kind, i.key) IN (('plate', c.plate_key), ('vin', c.vin_key))
        )
        AND (SELECT count(*) = 1 AND bool_and(
                        m.vehicle_id = c.vehicle_id AND m.source_ordinal = c.source_ordinal AND NOT m.ambiguous_latest)
             FROM (SELECT v.vehicle_id, v.source_ordinal, v.ambiguous_latest FROM dmr.vehicle v
                   WHERE v.dataset_id = a.id AND v.plate IS NOT NULL
                     AND upper(regexp_replace(v.plate, '[[:space:]-]+', '', 'g')) = c.plate_key
                   LIMIT 2) m)
        AND (SELECT count(*) = 1 AND bool_and(
                        m.vehicle_id = c.vehicle_id AND m.source_ordinal = c.source_ordinal AND NOT m.ambiguous_latest)
             FROM (SELECT v.vehicle_id, v.source_ordinal, v.ambiguous_latest FROM dmr.vehicle v
                   WHERE v.dataset_id = a.id AND v.vin IS NOT NULL AND upper(btrim(v.vin)) = c.vin_key
                   LIMIT 2) m)
        AND (SELECT xpath_exists('/d:Statistik/d:KoeretoejOplysningGrundStruktur',
                                 XMLPARSE(DOCUMENT r.payload), ARRAY[ARRAY['d','http://skat.dk/dmr/2007/05/31/']])
             FROM dmr.raw_record r WHERE r.dataset_id = a.id AND r.ordinal = c.source_ordinal
             LIMIT 1)
    )
) FROM active a;
