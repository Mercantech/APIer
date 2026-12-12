-- Synthetic records; integration/run.py loads the schema and the actual lookup function.
CREATE ROLE dmr_reader NOLOGIN;
GRANT USAGE ON SCHEMA dmr TO dmr_reader;
INSERT INTO dmr.dataset (id, source_name, source_time, sha256, scope, record_count, projection_version)
VALUES (1, 'synthetic endpoint checks', '2026-01-01T00:00:00Z', repeat('0', 64), 'full', 1, 3);
INSERT INTO dmr.active_dataset (dataset_id) VALUES (1);
CREATE TABLE dmr.fixture_raw PARTITION OF dmr.raw_record FOR VALUES IN (1);
CREATE TABLE dmr.fixture_vehicle PARTITION OF dmr.vehicle FOR VALUES IN (1);
INSERT INTO dmr.make VALUES (1, 'make', 'Testfabrik');
INSERT INTO dmr.model VALUES (1, 'make', 'model', 'Testmodel');
INSERT INTO dmr.raw_record VALUES
    (1, 1, 'fixture-vehicle', '<Statistik><ModelAar>2026</ModelAar></Statistik>');
INSERT INTO dmr.vehicle (dataset_id, vehicle_id, source_ordinal, make_id, model_id,
                         plate, vin, status, ambiguous_latest)
VALUES (1, 'fixture-vehicle', 1, 'make', 'model', 'QA00001', 'SYNTHETICVIN00001', 'Registreret', false);
