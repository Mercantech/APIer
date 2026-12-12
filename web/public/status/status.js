import {overview, rowsFor, endpointHistory, median, sources} from './model.js';

const feed = 'https://mercantech.github.io/APIer/history.json';
const runsUrl = 'https://github.com/Mercantech/APIer/actions/runs/';
const names = {live: 'Produktion', integration: 'Docker'};
const outcomes = {fail: 'Fejlet', missing: 'Mangler', pass: 'Bestået'};
const jobs = {failure: 'Fejlet', cancelled: 'Afbrudt', skipped: 'Sprunget over', success: 'Bestået', missing: 'Mangler'};
const events = {push: 'Push', schedule: 'Planlagt', workflow_dispatch: 'Manuel'};
const dateFormat = new Intl.DateTimeFormat('da-DK', {
  timeZone: 'Europe/Copenhagen', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
});
const time = run => dateFormat.format(run.time);
const duration = ms => ms == null ? '—' : ms.toLocaleString('da-DK') + ' ms';
const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
let selected = sources.includes(query.get('test')) ? query.get('test') : '';
let opened = query.get('endpoint');
let model;
const rowsBySource = new Map();
let lastFeed;
let refreshing = false;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function status(state, label = outcomes[state]) {
  const node = el('span', 'result ' + state);
  const mark = el('span', 'symbol', {pass:'✓', fail:'×', missing:'?'}[state]);
  mark.setAttribute('aria-hidden', 'true');
  node.append(mark, label);
  return node;
}

function jobState(run, source) {
  const value = run?.[source];
  if (value === 'success') return 'pass';
  return value === 'failure' ? 'fail' : 'missing';
}

function runLink(run, text = '#' + run.number) {
  const link = el('a', 'run-link', text);
  link.href = runsUrl + run.id + '/attempts/' + run.attempt;
  link.title = 'GitHub Actions, forsøg ' + run.attempt;
  return link;
}

function renderSummary() {
  const all = rowsFor(model);
  const suites = Object.entries(model.suites);
  const passed = all.filter(r => r.state === 'pass').length;
  const failed = all.filter(r => r.state === 'fail').length;
  const stale = suites.some(([, suite]) => suite.stale);
  const jobFailed = suites.some(([s, suite]) => jobState(suite.run, s) === 'fail');
  const incomplete = suites.some(([s, suite]) => jobState(suite.run, s) !== 'pass');
  let badge = status('pass', 'Alle tests bestod');
  if (failed || jobFailed) badge = status('fail', failed ? failed + (failed === 1 ? ' endpoint fejlede' : ' endpoints fejlede') : 'Testkørsel fejlede');
  else if (passed !== all.length || incomplete) badge = status('missing', 'Ufuldstændig måling');
  else if (stale) badge = status('missing', 'Ældre målinger');
  $('outcome').replaceChildren(badge);
  $('passed').textContent = passed;
  $('total').textContent = 'af ' + all.length + ' endpoints bestod';
  $('suites').replaceChildren(...suites.map(([source, {run, passed, count, stale}]) => {
    const line = el('div', 'suite');
    const label = status(jobState(run, source), names[source]);
    label.title = jobs[run?.[source]] || jobs.missing;
    line.append(label, el('strong', '', passed + '/' + count));
    if (run) line.append(runLink(run), el('span', stale ? 'missing' : '', time(run)));
    else line.append(el('span', 'missing', 'Ingen data'));
    return line;
  }));
  $('runs-summary').textContent = 'GitHub Actions  (' + model.runs.length + (model.runs.length === 1 ? ' kørsel' : ' kørsler') + ' de seneste 14 dage)';
  const explain = el('p', 'run-note', 'Et endpoint kan optræde i begge miljøer. Oversigten bruger den seneste kørsel i hvert miljø. En bestået adgangstest betyder, at en anonym forespørgsel blev afvist som forventet.');
  $('run-list').replaceChildren(explain);
  appendPage($('run-list'), model.runs, run => {
    const line = el('div', 'run-row');
    line.append(runLink(run), el('span', '', time(run)), el('span', '', events[run.event]));
    for (const s of sources) line.append(status(jobState(run, s), names[s] + ' (' + jobs[run[s]] + ')'));
    return line;
  });
  renderChart();
}

function renderChart() {
  const run = model.suites.live.run;
  const data = (run?.checks ?? []).filter(c => c[1] === 'live' && Number.isFinite(c[5]));
  const graph = $('graph');
  $('chart-help').hidden = $('inspect').hidden = !data.length;
  $('median').textContent = '';
  if (!data.length) {
    graph.replaceChildren(el('p', '', 'Ingen målte svartider i den seneste produktionsrapport.'));
    return;
  }
  const times = data.map(c => c[5]);
  const max = Math.max(...times);
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  const ceiling = Math.max(2, Math.ceil(max / unit) * unit);
  const mid = median(times);
  $('median').append('Median ', el('strong', '', duration(mid)));
  const plot = el('div', 'plot');
  const ruler = el('div', 'axis');
  for (const n of [ceiling, ceiling / 2, 0]) ruler.append(el('span', '', n.toLocaleString('da-DK')));
  const bars = data.map(([, , , , passed, ms]) => {
    const bar = el('span', passed ? 'bar' : 'bar failed');
    bar.style.height = 100 * ms / ceiling + '%';
    return bar;
  });
  const slider = el('input', 'selector');
  slider.type = 'range';
  slider.min = 0;
  slider.max = data.length - 1;
  slider.setAttribute('aria-label', 'Udforsk svartider i millisekunder med piletasterne');
  const guide = el('span', 'guide');
  guide.style.bottom = 100 * mid / ceiling + '%';
  plot.append(...bars, guide, slider);
  graph.replaceChildren(ruler, plot);
  let current;
  function show(index) {
    if (index === current) return;
    bars[current]?.classList.remove('chosen');
    current = index;
    bars[current].classList.add('chosen');
    const [key, , , , , ms] = data[index];
    slider.value = index;
    slider.setAttribute('aria-valuetext', key + ', ' + duration(ms));
    const action = $('inspect');
    action.replaceChildren(el('code', '', key), el('strong', '', duration(ms)), el('span', 'inspect-label', 'Vis historik'));
    action.onclick = () => showRoute(key);
  }
  slider.oninput = () => show(Number(slider.value));
  slider.onpointermove = event => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = slider.getBoundingClientRect();
    show(Math.min(data.length - 1, Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * data.length))));
  };
  slider.onkeydown = event => {
    if (event.key !== 'Enter') return;
    // The browser would otherwise activate the newly focused row and close it again.
    event.preventDefault();
    showRoute(data[current][0]);
  };
  show(times.indexOf(max));
}

function appendPage(container, items, render, start = 0) {
  const limit = start + 10;
  container.append(...items.slice(start, limit).map(render));
  if (items.length <= limit) return;
  const button = el('button', 'btn ghost sm more', 'Vis flere (' + (items.length - limit) + ')');
  button.type = 'button';
  button.onclick = () => {
    button.remove();
    const previous = container.lastElementChild;
    appendPage(container, items, render, limit);
    previous.nextElementSibling.querySelector('a')?.focus({preventScroll:true});
  };
  container.append(button);
}

function checkLabel(check) {
  if (check.expected === 401) return 'Adgangstest';
  if (check.expected === 404) return 'Ukendt ressource';
  return names[check.source];
}

function detail(row, history) {
  const body = el('div', 'detail');
  const heading = el('div', 'detail-heading');
  heading.append(el('h3', '', 'Historik for endpointet'));
  const close = el('button', 'reset', 'Luk historik');
  close.onclick = () => body.previousElementSibling.click();
  heading.append(close);
  body.append(heading);
  const labels = row.tests.map(s => names[s]).join(' og ');
  const info = el('p', '', labels + ' i op til 14 dage. Tiderne måles fra GitHub Actions. En streg betyder, at der ikke er målt en tid.');
  body.append(info);
  if (row.latest.some(c => c.expected === 401)) body.append(el('p', 'note', 'Adgangstesten forventer HTTP 401 ved kald uden login.'));
  if (row.latest.some(c => c.expected === 404)) body.append(el('p', 'note', 'Testen forventer HTTP 404 ved opslag på en ukendt ressource.'));
  if (!history.length) body.append(el('p', '', 'Der er endnu ingen kørsler i dette miljø.'));
  const peak = Math.max(1, ...history.flatMap(entry => entry.checks.map(c => c.ms)));
  appendPage(body, history, ({run, checks}) => {
    const entry = el('div', 'entry');
    const link = runLink(run, '#' + run.number + '  ' + time(run));
    entry.append(link);
    const list = el('div', 'checks');
    for (const check of checks) {
      const line = el('div', 'check');
      const source = el('span', '', names[check.source]);
      if (checkLabel(check) !== names[check.source]) source.append(el('small', '', checkLabel(check)));
      const http = el('span', 'response', check.actual != null ? 'HTTP ' + check.actual : check.state === 'fail' ? 'Intet svar' : 'Ingen data');
      if (check.expected) http.append(el('small', '', 'Forventet ' + check.expected));
      const scale = el('span', 'scale');
      const mark = el('span', check.state);
      mark.style.width = 100 * check.ms / peak + '%';
      if (check.ms != null) scale.append(mark);
      line.append(source, status(check.state), http, scale, el('strong', '', duration(check.ms)));
      list.append(line);
    }
    entry.append(list);
    return entry;
  });
  return body;
}

function rowButton(row, index) {
  const wrap = el('div', 'endpoint');
  const trigger = el('button', 'row');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.type = 'button';
  const route = el('span', 'route');
  route.append(el('span', 'method ' + row.method, row.method), el('code', '', row.path));
  const env = el('span', 'environment', row.tests.map(s => names[s]).join(' + '));
  const reading = row.measurement;
  if (reading.expected === 401 || reading.expected === 404) env.append(el('small', '', checkLabel(reading)));
  const value = el('span', 'duration', duration(reading.ms));
  if (row.tests.length > 1 && reading.ms != null) value.append(el('small', '', names[reading.source]));
  const trend = el('span', 'trend');
  row.history ??= endpointHistory(row, selected);
  const history = row.history;
  const recent = history.slice(0, 12);
  const spark = el('span', 'spark');
  for (const point of recent.reverse()) {
    const tick = el('span', point.state);
    tick.title = time(point.run) + ' – ' + outcomes[point.state] + ', ' + duration(point.ms);
    spark.append(tick);
  }
  const count = el('span', 'trend-count', history.filter(p => p.state === 'pass').length + '/' + history.length);
  trend.append(spark, count);
  trend.title = 'Beståede kørsler i perioden. Felterne viser de seneste 12, nyeste til højre.';
  const affordance = el('span', 'chevron');
  trigger.append(route, status(row.state), env, value, trend, affordance);
  trigger.setAttribute('aria-label', [row.key, outcomes[row.state], row.tests.map(s => names[s]).join(' og '),
    reading.ms == null ? 'Ingen svartid' : duration(reading.ms) + ' i ' + names[reading.source],
    count.textContent + ' kørsler bestået', 'Vis historik'].join(', '));
  wrap.append(trigger);
  function open() {
    const body = detail(row, history);
    body.id = 'detail-' + index;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', body.id);
    wrap.append(body);
  }
  if (opened === row.key) open();
  trigger.onclick = () => {
    const prev = $('rows').querySelector('[aria-expanded="true"]');
    if (prev) {
      prev.nextElementSibling.remove();
      prev.setAttribute('aria-expanded', 'false');
      prev.removeAttribute('aria-controls');
    }
    opened = prev === trigger ? null : row.key;
    if (opened) open();
    syncURL();
    trigger.focus({preventScroll: true});
    if (trigger.getBoundingClientRect().top < 80 || trigger.getBoundingClientRect().bottom > innerHeight - 130) {
      trigger.scrollIntoView({block:'start'});
    }
  };
  return wrap;
}

function syncURL() {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({test:selected, endpoint:opened, q:$('q').value, state:$('state').value, order:$('order').value})) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history.replaceState(null, '', url);
}

function showRoute(key) {
  resetFilters();
  opened = key;
  renderRows();
  focusRoute();
}

function focusRoute() {
  const button = $('rows').querySelector('[aria-expanded="true"]');
  button?.focus({preventScroll:true});
  button?.scrollIntoView({block:'start'});
}

function renderRows() {
  const words = $('q').value.toLowerCase().trim().split(/\s+/);
  const state = $('state').value;
  const order = $('order').value;
  const rank = {fail:0, missing:1, pass:2};
  for (const button of document.querySelectorAll('[data-source]')) {
    button.setAttribute('aria-pressed', String(button.dataset.source === selected));
  }
  if (!rowsBySource.has(selected)) rowsBySource.set(selected, rowsFor(model, selected));
  const rows = rowsBySource.get(selected);
  const shown = rows.filter(r => (!state || r.state === state) && words.every(w => r.key.toLowerCase().includes(w)));
  const byRoute = (a,b) => a.path.localeCompare(b.path, 'da') || a.method.localeCompare(b.method);
  shown.sort((a,b) => {
    if (order === 'path') return byRoute(a,b);
    if (!order) return rank[a.state] - rank[b.state] || byRoute(a,b);
    const x = a.measurement.ms, y = b.measurement.ms;
    if (x == null || y == null) return (x == null) - (y == null) || byRoute(a,b);
    return (order === 'slow' ? y - x : x - y) || byRoute(a,b);
  });
  $('count').textContent = shown.length === rows.length ? rows.length : shown.length + ' af ' + rows.length;
  $('empty').hidden = !!shown.length;
  $('rows').replaceChildren(...shown.map(rowButton));
  syncURL();
}

function resetFilters() {
  selected = '';
  opened = null;
  for (const id of ['q', 'state', 'order']) $(id).value = '';
}

$('filters').onreset = event => {
  event.preventDefault();
  resetFilters();
  renderRows();
};
$('filters').onsubmit = event => event.preventDefault();
$('filters').oninput = renderRows;
for (const el of document.querySelectorAll('[data-source]')) {
  el.onclick = () => { selected = el.dataset.source; renderRows(); };
}
for (const id of ['q', 'state', 'order']) $(id).value = query.get(id) || '';

function message(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  $('refresh').disabled = true;
  $('loading').hidden = !!model;
  try {
    const response = await fetch(feed + '?t=' + Math.floor(Date.now() / 60000), {
      cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    const next = overview(data);
    if (!next.runs.length) {
      message('Der er endnu ingen testkørsler at vise. Prøv igen efter næste kørsel.');
      return;
    }
    const first = !model;
    const same = data.generatedAt === lastFeed && model &&
      sources.every(s => next.suites[s].stale === model.suites[s].stale);
    model = next;
    const stale = sources.filter(s => model.suites[s].stale);
    message(stale.length ? 'Målingerne er ældre end forventet for ' + stale.map(s => names[s]).join(' og ') + '. Se kørselstidspunkterne nedenfor.' : '');
    if (!same) {
      rowsBySource.clear();
      renderSummary();
      renderRows();
      lastFeed = data.generatedAt;
    }
    $('content').hidden = $('overview').hidden = false;
    if (first && opened) focusRoute();
  } catch {
    message('Kunne ikke hente testresultaterne.' + (model ? ' De senest hentede målinger vises stadig.' : '') + ' Prøv igen, eller åbn GitHub Actions.');
  } finally {
    $('loading').hidden = true;
    refreshing = false;
    $('refresh').disabled = false;
  }
}
$('refresh').onclick = refresh;
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60000);
