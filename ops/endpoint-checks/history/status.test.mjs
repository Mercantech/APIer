import assert from 'node:assert/strict';
import test from 'node:test';
import {endpointHistory, median, overview, rowsFor} from '../../../web/public/status/model.js';

const route = 'GET /api/v1/motorregister/recent';
const live = [route, 'live', 401, 401, true, 28];
const isolated = [route, 'integration', 200, 200, true, 12];
const full = {id: 11, at: '2026-12-12T06:17:00Z', live: 'success', integration: 'success', checks: [live, isolated]};
const hourly = {id: 12, at: '2026-12-12T07:17:00Z', live: 'success', integration: 'skipped', checks: [live]};

function model(...runs) {
  const routes = {live: [route], integration: [route]};
  return overview({version: 1, routes, runs}, Date.parse('2026-12-12T08:00:00Z'));
}

test('hourly checks update production and retain the last scheduled integration result', () => {
  const data = model(full, hourly);
  assert.equal(data.suites.live.run.id, hourly.id);
  assert.equal(data.suites.integration.run.id, full.id);
  assert.equal(rowsFor(data)[0].state, 'pass');
  assert.equal(rowsFor(data, 'integration')[0].measurement.ms, 12);
});

test('a missing report supersedes earlier successes without claiming a failed response', () => {
  const data = model(full, {...hourly, live: 'missing', checks: []});
  assert.equal(data.suites.live.passed, 0);
  assert.equal(rowsFor(data)[0].state, 'missing');
  const [row] = rowsFor(data, 'live');
  assert.equal(row.measurement.ms, null);
  assert.deepEqual(endpointHistory(row, 'live').map(item => item.state), ['missing', 'pass']);
});

test('401 passes an anonymous access check only when the expected status matches', () => {
  assert.equal(rowsFor(model(hourly), 'live')[0].state, 'pass');
  const mismatch = {...hourly, checks: [[route, 'live', 200, 401, true, 28]]};
  assert.equal(rowsFor(model(mismatch), 'live')[0].state, 'fail');
});

test('one failed contract fails the endpoint even with a matching HTTP status', () => {
  const bad = [route, 'integration', 200, 200, false, 18];
  const data = model({...full, integration: 'failure', checks: [live, isolated, bad]});
  const [row] = rowsFor(data);
  assert.equal(row.state, 'fail');
  assert.equal(endpointHistory(row)[0].state, 'fail');
  assert.equal(data.suites.integration.passed, 0);
  assert.equal(data.suites.live.passed, 1);
});

test('a measured zero is distinct from an older report without timing', () => {
  const zero = [route, 'live', 401, 401, true, 0];
  const legacy = [route, 'integration', 200, 200, true, null];
  const data = model({...full, checks: [zero, legacy]});
  assert.equal(rowsFor(data)[0].measurement.ms, 0);
  assert.equal(rowsFor(data, 'integration')[0].state, 'pass');
  assert.equal(rowsFor(data, 'integration')[0].measurement.ms, null);
  assert.equal(median([null, 8, 0]), 4);
  assert.equal(median([null]), null);
});

test('history groups both jobs and sorts by timestamp, including reruns of older IDs', () => {
  const rerun = {...full, id: 8, at: '2026-12-12T07:45:00Z'};
  const [row] = rowsFor(model(full, rerun, hourly));
  assert.deepEqual(endpointHistory(row).map(item => [item.run.id, item.checks.length]),
    [[8, 2], [12, 1], [11, 2]]);
  assert.deepEqual(endpointHistory(row, 'integration').map(item => item.run.id), [8, 11]);
});
