export const sources = ['live', 'integration'];

export function median(values) {
  const times = values.filter(Number.isFinite).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return times.length ? (times[mid] + times[times.length - 1 - mid]) / 2 : null;
}

function result(points) {
  if (points.some(point => point.state === 'fail')) return 'fail';
  return points.length && points.every(point => point.state === 'pass') ? 'pass' : 'missing';
}

// Prefer the live measurement. The isolated suite can have multiple scenarios
// per operation (e.g. creating a record and repeating an invalid request).
export function representative(points) {
  return points.find(p => p.source === 'live' && p.ms != null)
    ?? points.find(p => p.expected < 400 && p.ms != null)
    ?? points.find(p => p.ms != null) ?? points[0];
}

export function endpointHistory(row, selected = '') {
  const runs = new Map();
  for (const [source, points] of Object.entries(row.series)) {
    if (selected && source !== selected) continue;
    for (const entry of points) {
      if (!runs.has(entry.run.id)) runs.set(entry.run.id, {run: entry.run, checks: []});
      runs.get(entry.run.id).checks.push(...entry.checks);
    }
  }
  return [...runs.values()].sort((a, b) => b.run.time - a.run.time).map(({run, checks}) =>
    ({run, checks, state: result(checks), ms: representative(checks).ms}));
}

export function overview(data, now = Date.now()) {
  if (data.version !== 1 || !Array.isArray(data.runs) ||
      !sources.every(s => Array.isArray(data.routes?.[s]) && data.routes[s].length)) {
    throw new Error('Ukendt rapportformat');
  }
  const routes = new Map();
  for (const source of sources) {
    for (const key of data.routes[source]) {
      if (!routes.has(key)) {
        const [method, path] = key.split(' ');
        routes.set(key, {key, method, path, series: {}});
      }
      routes.get(key).series[source] = [];
    }
  }
  const runs = data.runs.map(run => ({...run, time: Date.parse(run.at)})).sort((a, b) => b.time - a.time);
  if (runs.some(r => !Number.isSafeInteger(r.id) || !Number.isFinite(r.time) || !Array.isArray(r.checks))) {
    throw new Error('Ugyldig kørsel');
  }
  const suites = {};
  for (const source of sources) {
    const keys = data.routes[source];
    const scheduled = runs.filter(r => r[source] !== 'skipped');
    const latest = scheduled[0];
    for (const run of scheduled) {
      const byRoute = new Map();
      for (const [key, suite, expected, actual, passed, ms] of run.checks) {
        if (suite !== source) continue;
        if (!byRoute.has(key)) byRoute.set(key, []);
        const untested = actual == null && ms == null && !passed;
        byRoute.get(key).push({source, expected, actual, ms,
          state: untested ? 'missing' : passed && actual === expected ? 'pass' : 'fail'});
      }
      for (const key of keys) {
        const checks = byRoute.get(key) ?? [{source, state: 'missing', ms: null}];
        routes.get(key).series[source].push({run, checks, state: result(checks)});
      }
    }
    const passed = keys.filter(key => routes.get(key).series[source][0]?.state === 'pass').length;
    suites[source] = {
      run: latest, passed, count: keys.length,
      stale: !!latest && now - latest.time > (source === 'live' ? 3 : 9) * 3600000
    };
  }
  return {runs, suites, routes};
}

export function rowsFor(model, selected = '') {
  const rows = [];
  for (const route of model.routes.values()) {
    if (selected && !route.series[selected]) continue;
    const tests = Object.keys(route.series).filter(s => !selected || selected === s);
    const latest = tests.flatMap(source => route.series[source][0]?.checks ?? [{source, state: 'missing', ms: null}]);
    rows.push({...route, tests, latest, state: result(latest), measurement: representative(latest)});
  }
  return rows;
}
