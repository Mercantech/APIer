-- Export the public demo's dated aggregate snapshot with:
-- psql -XqAt -d motorregister -f ops/export-dmr-demo-figures.sql > figures.json
-- Requires read access to the register tables. Run once per published snapshot,
-- then validate and replace web/public/demo/motorregister/figures.json.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '75s';
SET LOCAL lock_timeout = '2s';
SET LOCAL temp_file_limit = '32MB';
SET LOCAL work_mem = '12MB';
SET LOCAL max_parallel_workers_per_gather = 0;
SET LOCAL jit = off;
SET LOCAL timezone = 'UTC';

SELECT d.id FROM dmr.active_dataset a JOIN dmr.dataset d ON d.id = a.dataset_id
WHERE a.singleton AND d.scope = 'full' AND d.projection_version = 3
  AND d.registered_count > 0 AND d.ambiguous_vehicle_count IS NOT NULL
\gset snapshot_

-- Each vehicle appears once. Keep technical classifications with conflicting
-- latest observations out of both rankings. Missing codes stay in the denominator.
WITH groups AS MATERIALIZED (
    SELECT grouping(kind_id) AS no_kind, grouping(make_id) AS no_make,
           kind_id, make_id, count(*) AS vehicles
    FROM dmr.vehicle
    WHERE dataset_id = :snapshot_id AND NOT ambiguous_latest
    GROUP BY GROUPING SETS ((kind_id), (make_id), ())
), by_kind AS (
    SELECT k.name, sum(g.vehicles)::bigint AS vehicles
    FROM groups g JOIN dmr.kind k ON k.dataset_id = :snapshot_id AND k.id = g.kind_id
    WHERE g.no_kind = 0
    GROUP BY k.name ORDER BY vehicles DESC, k.name LIMIT 6
), by_make AS (
    SELECT upper(m.name) AS name, sum(g.vehicles)::bigint AS vehicles
    FROM groups g JOIN dmr.make m ON m.dataset_id = :snapshot_id AND m.id = g.make_id
    WHERE g.no_make = 0
    GROUP BY upper(m.name) ORDER BY vehicles DESC, name LIMIT 6
)
SELECT jsonb_pretty(jsonb_build_object(
    'sourceTime', d.source_time, 'sourceName', d.source_name,
    'registered', d.registered_count, 'sourceRecords', d.record_count,
    'kinds', (SELECT count(*) FROM dmr.kind WHERE dataset_id = d.id),
    'makes', (SELECT count(*) FROM dmr.make WHERE dataset_id = d.id),
    'models', (SELECT count(*) FROM dmr.model WHERE dataset_id = d.id),
    'variants', (SELECT count(*) FROM dmr.variant WHERE dataset_id = d.id),
    'classifiedPopulation', g.vehicles,
    'topKinds', (SELECT jsonb_agg(to_jsonb(k) ORDER BY vehicles DESC, name) FROM by_kind k),
    'topMakes', (SELECT jsonb_agg(to_jsonb(m) ORDER BY vehicles DESC, name) FROM by_make m)
)) AS figures
FROM dmr.dataset d CROSS JOIN groups g
WHERE d.id = :snapshot_id AND g.no_kind = 1 AND g.no_make = 1
  AND g.vehicles = d.registered_count - d.ambiguous_vehicle_count
\gset
\echo :figures
COMMIT;
