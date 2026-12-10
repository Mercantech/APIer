-- dmr_stage contains one typed observation per source record, in source order.
-- Choose a deterministic display label if several names use the same code.
ANALYZE dmr_stage;

INSERT INTO dmr.kind(dataset_id, id, name)
SELECT @dataset_id, kind_id, coalesce(min(kind_name), kind_id)
FROM dmr_stage WHERE kind_id IS NOT NULL GROUP BY kind_id;

INSERT INTO dmr.make(dataset_id, id, name)
SELECT @dataset_id, make_id, coalesce(min(make_name), make_id)
FROM dmr_stage WHERE make_id IS NOT NULL GROUP BY make_id;

INSERT INTO dmr.model(dataset_id, make_id, id, name)
SELECT @dataset_id, make_id, model_id, coalesce(min(model_name), model_id)
FROM dmr_stage WHERE make_id IS NOT NULL AND model_id IS NOT NULL GROUP BY make_id, model_id;

INSERT INTO dmr.variant(dataset_id, make_id, model_id, id, name)
SELECT @dataset_id, make_id, model_id, variant_id, coalesce(min(variant_name), variant_id)
FROM dmr_stage WHERE make_id IS NOT NULL AND model_id IS NOT NULL AND variant_id IS NOT NULL
GROUP BY make_id, model_id, variant_id;

INSERT INTO dmr.kind_make
SELECT DISTINCT @dataset_id, kind_id, make_id FROM dmr_stage
WHERE kind_id IS NOT NULL AND make_id IS NOT NULL;

INSERT INTO dmr.kind_model
SELECT DISTINCT @dataset_id, kind_id, make_id, model_id FROM dmr_stage
WHERE kind_id IS NOT NULL AND make_id IS NOT NULL AND model_id IS NOT NULL;

INSERT INTO dmr.kind_variant
SELECT DISTINCT @dataset_id, kind_id, make_id, model_id, variant_id FROM dmr_stage
WHERE kind_id IS NOT NULL AND make_id IS NOT NULL AND model_id IS NOT NULL AND variant_id IS NOT NULL;

-- Rank ALL states before applying the registered filter. An older registration
-- must never reappear after deregistration. An undated non-active observation
-- cannot reliably be ordered and therefore cannot confirm an active result.
-- Vehicle event time breaks ties only between already-confirmed registrations.
CREATE TEMP TABLE dmr_vehicle_projection ON COMMIT DROP AS
WITH registration_events AS (
    SELECT vehicle_id, ordinal, status, status_time, vehicle_status_time, fingerprint,
           dense_rank() OVER (PARTITION BY vehicle_id ORDER BY status_time DESC NULLS LAST) AS registration_rank,
           bool_or(status_time IS NULL AND status IS DISTINCT FROM 'Registreret')
               OVER (PARTITION BY vehicle_id) AS unresolved_status
    FROM dmr_stage
    WHERE vehicle_id IS NOT NULL AND (status_time IS NULL OR status_time <= @source_time)
), latest AS (
    SELECT vehicle_id, ordinal, fingerprint,
           bool_and(status IS NOT DISTINCT FROM 'Registreret') OVER (PARTITION BY vehicle_id) AS registered,
           dense_rank() OVER (PARTITION BY vehicle_id ORDER BY vehicle_status_time DESC NULLS LAST) AS detail_rank
    FROM registration_events WHERE registration_rank = 1 AND NOT unresolved_status
), representatives AS (
    SELECT vehicle_id, max(ordinal) AS ordinal, count(DISTINCT fingerprint) > 1 AS ambiguous
    FROM latest WHERE registered AND detail_rank = 1 GROUP BY vehicle_id
)
SELECT @dataset_id::bigint AS dataset_id, s.vehicle_id, s.ordinal AS source_ordinal, s.kind_id, s.make_id,
       CASE WHEN s.make_id IS NOT NULL THEN s.model_id END AS model_id,
       CASE WHEN s.make_id IS NOT NULL AND s.model_id IS NOT NULL THEN s.variant_id END AS variant_id,
       s.plate, s.vin, s.model_year, s.status, s.status_time, s.vehicle_status_time,
       r.ambiguous AS ambiguous_latest
FROM representatives r JOIN dmr_stage s ON s.ordinal = r.ordinal;

-- Keep the immediate FK trigger queue bounded per INSERT. Sorting and
-- duplicate resolution run once; each batch reads one indexed ordinal range.
CREATE UNIQUE INDEX ON dmr_vehicle_projection (source_ordinal);
ANALYZE dmr_vehicle_projection;
INSERT INTO dmr.ambiguous_identifier(dataset_id, kind, key)
SELECT DISTINCT @dataset_id, k.kind, k.key
FROM dmr_vehicle_projection p
JOIN dmr_stage s ON s.vehicle_id = p.vehicle_id AND s.status_time IS NOT DISTINCT FROM p.status_time
    AND s.vehicle_status_time IS NOT DISTINCT FROM p.vehicle_status_time
CROSS JOIN LATERAL (VALUES
    ('plate', upper(regexp_replace(s.plate, '[[:space:]-]+', '', 'g'))),
    ('vin', upper(btrim(s.vin)))
) k(kind, key)
WHERE p.ambiguous_latest AND s.status = 'Registreret' AND k.key <> '';

DO $copy_projection$
DECLARE
    batch_start bigint;
    last_ordinal bigint;
    batch_size CONSTANT integer := 10000;
BEGIN
    SELECT min(source_ordinal), max(source_ordinal) INTO batch_start, last_ordinal
    FROM dmr_vehicle_projection;
    WHILE batch_start <= last_ordinal LOOP
        INSERT INTO dmr.vehicle(dataset_id, vehicle_id, source_ordinal, kind_id, make_id, model_id,
                                variant_id, plate, vin, model_year, status, status_time, ambiguous_latest)
        SELECT dataset_id, vehicle_id, source_ordinal, kind_id, make_id, model_id, variant_id,
               plate, vin, model_year, status, status_time, ambiguous_latest
        FROM dmr_vehicle_projection
        WHERE source_ordinal >= batch_start AND source_ordinal < batch_start + batch_size;
        batch_start := batch_start + batch_size;
    END LOOP;
END
$copy_projection$;

-- A currently registered plate or VIN can also match multiple distinct
-- vehicle IDs. The other identifier on each vehicle can remain unambiguous.
INSERT INTO dmr.ambiguous_identifier(dataset_id,kind,key)
SELECT @dataset_id, 'plate', upper(regexp_replace(plate, '[[:space:]-]+', '', 'g'))
FROM dmr.vehicle WHERE dataset_id=@dataset_id AND plate IS NOT NULL
GROUP BY upper(regexp_replace(plate, '[[:space:]-]+', '', 'g'))
HAVING count(*) > 1 AND upper(regexp_replace(plate, '[[:space:]-]+', '', 'g')) <> ''
ON CONFLICT DO NOTHING;
INSERT INTO dmr.ambiguous_identifier(dataset_id,kind,key)
SELECT @dataset_id, 'vin', upper(btrim(vin))
FROM dmr.vehicle WHERE dataset_id=@dataset_id AND vin IS NOT NULL
GROUP BY upper(btrim(vin))
HAVING count(*) > 1 AND upper(btrim(vin)) <> ''
ON CONFLICT DO NOTHING;
