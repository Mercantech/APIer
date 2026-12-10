-- dmr_stage contains one typed observation per source record, in source order.
-- Original spellings are preserved in raw_record. Choose a deterministic
-- display label if the source uses several names for the same catalog code.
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

-- Resolve the newest status by source timestamp. For tied dates choose a
-- repeatable representative and flag differing projected values for review.
CREATE TEMP TABLE dmr_vehicle_projection ON COMMIT DROP AS
WITH ranked AS (
    SELECT s.*,
           dense_rank() OVER (PARTITION BY vehicle_id ORDER BY status_date::timestamptz DESC NULLS LAST) AS freshness
    FROM dmr_stage s WHERE vehicle_id IS NOT NULL
), representatives AS (
    SELECT vehicle_id, max(ordinal) AS ordinal,
           CASE WHEN count(*) = 1 THEN false
                ELSE count(DISTINCT (kind_id, make_id, model_id, variant_id, plate, vin, model_year, status)) > 1
           END AS ambiguous
    FROM ranked WHERE freshness = 1 GROUP BY vehicle_id
)
SELECT @dataset_id::bigint AS dataset_id, s.vehicle_id, s.ordinal AS source_ordinal, s.kind_id, s.make_id,
       CASE WHEN s.make_id IS NOT NULL THEN s.model_id END AS model_id,
       CASE WHEN s.make_id IS NOT NULL AND s.model_id IS NOT NULL THEN s.variant_id END AS variant_id,
       s.plate, s.vin, s.model_year, s.status, s.status_date::timestamptz AS status_time,
       r.ambiguous AS ambiguous_latest
FROM representatives r JOIN dmr_stage s ON s.ordinal = r.ordinal;

-- Keep the immediate FK trigger queue bounded per INSERT. Sorting and
-- duplicate resolution run once; each batch reads one indexed ordinal range.
CREATE UNIQUE INDEX ON dmr_vehicle_projection (source_ordinal);
ANALYZE dmr_vehicle_projection;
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
