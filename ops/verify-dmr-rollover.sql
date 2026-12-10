-- Run immediately after publication, while both full datasets are retained:
-- psql -Xq -d motorregister -v old_id=2 -v new_id=3 -f ops/verify-dmr-rollover.sql
-- Use an internal account with SELECT on active_dataset, dataset, vehicle and
-- ambiguous_identifier in the dmr schema. Only aggregate counts are printed.
-- Nonzero exit means invalid versions, inconsistency, insufficient sample
-- coverage, or a database error. Repeating against the same active pair and
-- immutable datasets selects the same rows; this does not count all changes.
\set ON_ERROR_STOP on
\set VERBOSITY terse
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '2s';
SET LOCAL jit = off;
SET LOCAL max_parallel_workers_per_gather = 0;
WITH request AS (
  SELECT :'old_id'::bigint AS old_id, :'new_id'::bigint AS new_id
)
SELECT EXISTS (
  SELECT FROM request r
  JOIN dmr.dataset a ON a.id=r.old_id JOIN dmr.dataset b ON b.id=r.new_id
  JOIN dmr.active_dataset active ON active.dataset_id=b.id
  WHERE active.singleton AND a.id<>b.id AND a.source_time<b.source_time AND a.record_count>0 AND b.record_count>0
    AND a.scope='full' AND b.scope='full' AND a.projection_version IN (2,3) AND b.projection_version IN (2,3)
) AS ready \gset
\if :ready
\else
DO $$ BEGIN RAISE EXCEPTION 'Both full versions must be retained, and the newer version must be active'; END $$;
\endif

WITH directions AS MATERIALIZED (
  SELECT d.id AS source_id, d.record_count,
         CASE WHEN d.id=:'old_id'::bigint THEN :'new_id'::bigint ELSE :'old_id'::bigint END AS peer_id,
         CASE WHEN d.id=:'old_id'::bigint THEN 'removed' ELSE 'added' END AS direction
  FROM dmr.dataset d WHERE d.id IN (:'old_id'::bigint,:'new_id'::bigint)
), sample AS MATERIALIZED (
  -- At most 32 * 64 + 128 = 2,176 distinct vehicles per version. UNION
  -- deduplicates overlap with the tail; the unique source ordinal fixes order.
  -- Source order is deliberately sampled across the file, not randomized.
  SELECT d.direction,d.source_id,d.peer_id,p.*
  FROM directions d CROSS JOIN generate_series(0,31) i
  CROSS JOIN LATERAL (
    SELECT vehicle_id, plate, vin, status, ambiguous_latest FROM dmr.vehicle
    WHERE dataset_id=d.source_id AND source_ordinal > i*d.record_count/32
      AND source_ordinal <= (i+1)*d.record_count/32
    ORDER BY source_ordinal LIMIT 64
  ) p
  UNION
  SELECT d.direction,d.source_id,d.peer_id,p.*
  FROM directions d CROSS JOIN LATERAL (
    SELECT vehicle_id, plate, vin, status, ambiguous_latest FROM dmr.vehicle
    WHERE dataset_id=d.source_id ORDER BY source_ordinal DESC LIMIT 128
  ) p
), changed AS MATERIALIZED (
  SELECT s.* FROM sample s LEFT JOIN LATERAL (
    SELECT true AS present FROM dmr.vehicle WHERE dataset_id=s.peer_id AND vehicle_id=s.vehicle_id LIMIT 1
  ) peer ON true
  WHERE peer.present IS NULL
), keys AS MATERIALIZED (
  SELECT c.direction,c.source_id,c.peer_id,c.vehicle_id,k.kind,k.key
  FROM changed c CROSS JOIN LATERAL (VALUES
    ('plate',upper(regexp_replace(c.plate,'[[:space:]-]+','','g'))),
    ('vin',upper(btrim(c.vin)))
  ) k(kind,key)
  WHERE k.key<>''
), matches AS MATERIALIZED (
  SELECT k.direction,k.vehicle_id,k.kind,side.at_source,result.hits,result.same_vehicle,result.ambiguous_hit,
      EXISTS (SELECT FROM dmr.ambiguous_identifier a
              WHERE a.dataset_id=side.id AND a.kind=k.kind AND a.key=k.key) AS marked_ambiguous
  FROM keys k CROSS JOIN LATERAL (VALUES (k.source_id,true),(k.peer_id,false)) side(id,at_source)
  CROSS JOIN LATERAL (
    SELECT count(*) AS hits,coalesce(bool_or(h.vehicle_id=k.vehicle_id),false) AS same_vehicle,
           coalesce(bool_or(h.ambiguous_latest),false) AS ambiguous_hit
    FROM (
      (SELECT vehicle_id,ambiguous_latest FROM dmr.vehicle WHERE k.kind='plate' AND dataset_id=side.id AND plate IS NOT NULL
       AND upper(regexp_replace(plate,'[[:space:]-]+','','g'))=k.key LIMIT 2)
      UNION ALL
      (SELECT vehicle_id,ambiguous_latest FROM dmr.vehicle WHERE k.kind='vin' AND dataset_id=side.id AND vin IS NOT NULL
       AND upper(btrim(vin))=k.key LIMIT 2)
    ) h
  ) result
), pairs AS MATERIALIZED (
  SELECT a.direction,a.kind,a.marked_ambiguous AS source_ambiguous,a.hits AS source_hits,a.same_vehicle AS source_same,
         a.ambiguous_hit AS source_ambiguous_hit, b.ambiguous_hit AS peer_ambiguous_hit,
         b.marked_ambiguous AS peer_ambiguous,b.hits AS peer_hits,b.same_vehicle AS peer_same
  FROM matches a JOIN matches b USING(direction,vehicle_id,kind)
  WHERE a.at_source AND NOT b.at_source
), report AS (
  SELECT d.direction,k.kind,(SELECT count(*) FROM sample s WHERE s.direction=d.direction) AS sampled,
         (SELECT count(*) FROM changed s WHERE s.direction=d.direction) AS changed_ids,
         (SELECT count(*) FROM changed s WHERE s.direction=d.direction
                                             AND s.status IS DISTINCT FROM 'Registreret') AS wrong_status,
         (SELECT count(*) FROM changed s WHERE s.direction=d.direction)
             - count(p.kind) AS missing_source_keys,
         count(p.kind) FILTER (WHERE NOT source_ambiguous AND source_hits=1 AND source_same) AS checked_keys,
         count(p.kind) FILTER (WHERE source_ambiguous) AS source_conflicts_skipped,
         count(p.kind) FILTER (WHERE NOT source_ambiguous AND source_hits=1 AND source_same
                                    AND NOT peer_ambiguous AND peer_hits=0) AS absent_in_peer,
         count(p.kind) FILTER (WHERE NOT source_ambiguous AND source_hits=1 AND source_same
                                    AND NOT peer_ambiguous AND peer_hits=1 AND NOT peer_same) AS other_vehicle_in_peer,
         count(p.kind) FILTER (WHERE NOT source_ambiguous AND source_hits=1 AND source_same AND peer_ambiguous) AS peer_conflicts,
         count(p.kind) FILTER (WHERE (NOT source_ambiguous AND (source_hits<>1 OR NOT source_same OR source_ambiguous_hit))
                                   OR peer_same OR (NOT peer_ambiguous AND (peer_hits>1 OR peer_ambiguous_hit))) AS errors
  FROM directions d CROSS JOIN (VALUES('plate'),('vin')) k(kind)
  LEFT JOIN pairs p ON p.direction=d.direction AND p.kind=k.kind GROUP BY d.direction,k.kind
)
SELECT jsonb_agg(to_jsonb(r) ORDER BY direction,kind)::text AS probe_report,
       bool_and(errors=0 AND wrong_status=0) AS integrity_ok,
       bool_and(absent_in_peer + other_vehicle_in_peer > 0) AS both_directions_observed
FROM report r \gset
\echo :probe_report
\if :integrity_ok
\else
DO $$ BEGIN RAISE EXCEPTION 'Snapshot/key consistency check failed'; END $$;
\endif
\if :both_directions_observed
\else
DO $$ BEGIN RAISE EXCEPTION 'Inconclusive: no resolved lookup for one or more direction/key combinations in this bounded sample'; END $$;
\endif
COMMIT;
