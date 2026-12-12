import {createEngine, scenarios} from './engine.js';

const $ = id => document.getElementById(id);
const samples = new Map(scenarios.map(s => [s.status, s.request]));
const base = samples.get(200);
const collection = '/api/boeger';
const edit = {Authorization: 'Bearer redaktoer', 'Content-Type': 'application/json'};
const examples = {
  GET: base, HEAD: {...base, method:'HEAD'}, OPTIONS: {...base, method:'OPTIONS'},
  POST: samples.get(201), DELETE: samples.get(204),
  PUT: {...base, method:'PUT', headers:edit, body:'{"titel":"Hav","forfatter":"Alma"}'},
  PATCH: {...base, method:'PATCH', headers:edit, body:'{"titel":"Skov"}'}
};
const more = {HEAD:'Læs kun headers', OPTIONS:'Se tilladte metoder', PUT:'Erstat en bog', PATCH:'Ret et felt'};
for (const key of Object.keys(more)) samples.set(key, examples[key]);
let engine;
let lastTag;
let exchange;
const log = [];

function hasBody(method) {
  return ['POST','PUT','PATCH'].includes(method);
}

function showFields() {
  const withBody = hasBody($('method').value);
  $('type-label').hidden = $('body-label').hidden = !withBody;
  $('method').closest('form').classList.toggle('with-body', withBody);
}

function populate({method, path, headers, body}) {
  $('method').value = method;
  $('path').value = path;
  $('accept').value = headers.Accept ?? 'application/json';
  $('auth').value = headers.Authorization ?? '';
  $('type').value = headers['Content-Type'] ?? '';
  $('match').value = headers['If-Match'] ?? '';
  $('unless').value = headers['If-None-Match'] ?? '';
  $('conditions').open = !!($('match').value || $('unless').value);
  $('payload').value = body;
  showFields();
}

function read() {
  const method = $('method').value;
  const headers = {Accept: $('accept').value};
  if ($('auth').value) headers.Authorization = $('auth').value;
  if (hasBody(method) && $('type').value) headers['Content-Type'] = $('type').value;
  if ($('match').value.trim()) headers['If-Match'] = $('match').value.trim();
  if ($('unless').value.trim()) headers['If-None-Match'] = $('unless').value.trim();
  // Only the path and query go on the request line. Never use this URL for a network request.
  const typed = $('path').value.trim();
  const url = new URL('https://api.example.org' + typed);
  return {method, path:url.pathname + url.search, fragment:typed.includes('#'), headers,
    body:hasBody(method) ? $('payload').value : ''};
}

function fragment(parent, value, cls) {
  const span = document.createElement('span');
  span.className = 'apier-code-' + cls;
  span.textContent = value;
  parent.append(span);
}

// Keep protocol lines separate from the body. Raw mode preserves the submitted body exactly.
function message(pre, first, headers, body, raw) {
  const block = document.createElement('code');
  block.className = 'apier-code';
  fragment(block, first + '\r\n', 'keyword');
  for (const [name, value] of Object.entries(headers)) {
    fragment(block, name + ': ', 'property');
    fragment(block, value + '\r\n', 'string');
  }
  block.append('\r\n');
  if (body) {
    const content = document.createElement('code');
    const mime = headers['Content-Type'] || '';
    if (raw) content.textContent = body;
    else if (mime.includes('xml')) {
      content.className = 'language-markup';
      content.textContent = body;
      Prism.highlightElement(content);
    } else ApierCode.render(content, body, mime.includes('json') ? 'json' : 'text');
    block.append(content);
  }
  pre.replaceChildren(block);
}

function render({request, response}) {
  const {method, path, headers, body} = request;
  const sent = {Host:'api.example.org', ...headers};
  if (hasBody(method)) sent['Content-Length'] = new TextEncoder().encode(body).length;
  const raw = $('raw').checked;
  message($('wire-request'), method + ' ' + path + ' HTTP/1.1', sent, body, raw);
  message($('wire-response'), 'HTTP/1.1 ' + response.status + ' ' + response.reason,
    response.headers, response.body, raw);
  $('result-code').textContent = response.status + ' ' + response.reason;
  $('result-code').href = '#kode-' + response.status;
  $('result-code').dataset.group = Math.trunc(response.status / 100);
  $('database').textContent = response.database ? 'Bogdata blev brugt' : 'Intet databasekald';
  $('feedback').textContent = (log.length && log[0] !== exchange ? 'Tidligere svar. Bogdata er uændret. ' : '') +
    (request.fragment ? 'Fragmentet efter # hører til i klienten og er udeladt fra kaldet. ' : '') + response.explanation;
  $('next-action').textContent = response.action;
  $('follow').hidden = !response.headers.Location;
  $('sim-result').hidden = false;
}

function send() {
  const request = read();
  const response = engine.send(request);
  exchange = {request, response};
  if (response.headers.ETag) lastTag = response.headers.ETag;
  $('use-tag').disabled = !lastTag;
  log.unshift(exchange);
  log.splice(6);
  render(exchange);
  $('recent').replaceChildren('Seneste kald', ...log.map(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.request.method + ' ' + item.response.status;
    button.title = 'Vis tidligere svar på ' + item.request.method + ' ' + item.request.path;
    button.setAttribute('aria-pressed', String(item === exchange));
    button.onclick = () => {
      exchange = item;
      populate(item.request);
      render(item);
      for (const sibling of $('recent').querySelectorAll('button')) {
        sibling.setAttribute('aria-pressed', String(sibling === button));
      }
      reveal();
    };
    return button;
  }));
}

function start(request) {
  engine = createEngine();
  lastTag = null;
  log.length = 0;
  populate(request);
  send();
}

function reveal() {
  if (matchMedia('(max-width: 800px)').matches) {
    requestAnimationFrame(() => $('sim-result').scrollIntoView({block:'start'}));
  }
}
$('scenario').replaceChildren(...scenarios.map(s => new Option(s.status + '  ' + s.label, s.status)),
  ...Object.entries(more).map(([method, label]) => new Option(method + '  ' + label, method)));
$('load-case').onclick = () => {
  const key = $('scenario').value;
  start(samples.get(Number(key) || key));
  reveal();
};
$('reset-books').onclick = () => {
  $('scenario').value = '200';
  start(base);
};
$('raw').onchange = () => render(exchange);
$('request').onsubmit = event => {
  event.preventDefault();
  send();
  reveal();
};
$('method').onchange = () => {
  const method = $('method').value;
  if (method === 'POST' && $('path').value === base.path) $('path').value = collection;
  if (hasBody(method) && !$('payload').value) {
    $('payload').value = examples[method].body;
    $('type').value = 'application/json';
  }
  showFields();
};
$('use-tag').onclick = () => {
  const reading = ['GET','HEAD'].includes($('method').value);
  $('unless').value = reading ? lastTag : '';
  $('match').value = reading ? '' : lastTag;
};
$('follow').onclick = () => {
  const next = exchange.response.headers.Location;
  const request = exchange.response.status === 307 ? exchange.request : base;
  populate({...request, path:next});
  send();
};
document.addEventListener('click', event => {
  const link = event.target.closest('a[data-scenario],a[data-method]');
  if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const request = samples.get(Number(link.dataset.scenario)) ?? examples[link.dataset.method];
  if (!request) return;
  const scenario = scenarios.find(s => s.request === request);
  $('scenario').value = scenario?.status ?? request.method;
  start(request);
  reveal();
});
start(base);

// A separate book gives the versioning demo a repeatable starting point.
let shared;
const tags = {};
function readBook() {
  return shared.send(base);
}
function restart() {
  shared = createEngine();
  const current = readBook();
  for (const who of ['a','b']) {
    tags[who] = current.headers.ETag;
    $('tag-' + who).textContent = tags[who];
  }
  $('race-result').textContent = 'Begge læser “' + JSON.parse(current.body).titel + '”. Vælg hvem der gemmer først.';
}
function save(who, title) {
  const fields = {...edit};
  if ($('use-match').checked) fields['If-Match'] = tags[who];
  const before = readBook();
  const changed = before.headers.ETag !== tags[who];
  const result = shared.send({...examples.PUT, headers: fields, body:JSON.stringify({titel:title})});
  const after = readBook();
  const saved = JSON.parse(after.body).titel;
  if (result.status === 200) {
    tags[who] = after.headers.ETag;
    $('tag-' + who).textContent = tags[who];
  }
  const info = result.status === 412 ? 'Den gamle version blev afvist. Hent ændringen og sammenlign før et nyt forsøg.'
    : changed ? 'Den anden elevs rettelse blev overskrevet uden advarsel.' : 'Ændringen er gemt. Eleven har hentet den nye version.';
  $('race-result').textContent = result.status + ' ' + result.reason + '. Serverens titel er “' + saved + '”. ' + info;
}
$('save-a').onclick = () => save('a','Hav');
$('save-b').onclick = () => save('b','Skov');
$('race-again').onclick = restart;
restart();
