import {codes, lookupCodes} from './codes-data.js';
import {scenarios} from './engine.js';

const simulator = new Set(scenarios.map(scenario => scenario.status));
const demos = new Map([
  [404, ['Mød rumkatten på 404-siden', '/404/']],
  [418, ['Besøg tekanden', './teapot/']],
  [500, ['Prøv serverens brødrister', '/500/']]
]);
const families = ['Alle', 'Information', 'Succes', 'Omdirigering', 'Klientfejl', 'Serverfejl'];
const browser = document.getElementById('code-browser');
browser.innerHTML = `
  <div class="cb-tools">
    <label class="cb-search">
      <span class="sr-only">Søg i statuskoder, forklaringer og eksempler</span>
      <span class="ui-icon" aria-hidden="true" style="--icon:url(/ui/icons/search.svg)"></span>
      <input type="search" autocomplete="off" placeholder="Søg på 404, adgang eller ETag" aria-controls="cb-list">
    </label>
    <div class="cb-families" role="group" aria-label="Vis statusklasse"></div>
  </div>
  <section class="cb-body" aria-label="Kode og forklaring">
    <nav class="cb-catalog" aria-label="Slå en HTTP-kode op">
      <span class="cb-count" role="status"></span>
      <div id="cb-list" role="listbox" aria-label="HTTP-statuskoder" tabindex="0"></div>
    </nav>
    <div class="cb-details" aria-live="polite" aria-atomic="true"></div>
  </section>
  <p class="cb-source">Koderne følger <a href="https://www.iana.org/assignments/http-status-codes">IANA-registret</a> fra 8. december 2026. Prøv også at søge på 499 for at se, hvordan du håndterer en ukendt kode.</p>`;

const search = browser.querySelector('input');
const tools = browser.querySelector('.cb-tools');
const filters = browser.querySelector('.cb-families');
const list = browser.querySelector('#cb-list');
const detail = browser.querySelector('.cb-details');
const count = browser.querySelector('.cb-count');
let group = '';
let results = [];
let selected;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(text, href) {
  const node = element('a', text);
  node.href = href;
  return node;
}

function description(text) {
  const node = element('p');
  for (const [i, part] of text.split('`').entries()) {
    node.append(i % 2 ? element('code', part) : part);
  }
  return node;
}

function showDetail(item) {
  const {code, name, source, meaning, example, action, note} = item;
  const title = element('h3', code + ' ' + name);
  const family = Math.trunc(code / 100);
  detail.dataset.family = family;
  detail.replaceChildren(element('div', family + 'xx / ' + families[family], 'cb-class'), title);
  if (note) detail.append(element('p', note, 'cb-note'));
  detail.append(description(meaning), element('h4', 'Eksempel'), description(example),
    element('h4', 'Det kan du gøre'), description(action));

  const links = element('div', '', 'cb-links');
  if (demos.has(code)) {
    const demo = link(...demos.get(code));
    demo.className = 'cb-demo';
    links.append(demo);
  }
  if (simulator.has(code)) {
    const simulate = link('Prøv ' + code + ' i simulatoren', '#simulator');
    simulate.dataset.scenario = code;
    links.append(simulate);
  }
  links.append(link(source.label, source.href));
  const permalink = link('Link til ' + code, '#kode-' + code);
  if (navigator.clipboard?.writeText) {
    permalink.textContent = 'Kopiér link';
    permalink.onclick = async event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      try {
        await navigator.clipboard.writeText(permalink.href);
        permalink.textContent = 'Link kopieret';
        setTimeout(() => { permalink.textContent = 'Kopiér link'; }, 2000);
      } catch {
        permalink.onclick = null;
        permalink.textContent = 'Åbn link til ' + code;
      }
    };
  }
  links.append(permalink);
  detail.append(links);
}

function select(item, updateUrl) {
  const pos = results.indexOf(item);
  if (pos < 0) return;
  selected = item;
  tools.id = 'kode-' + item.code;
  list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
  const current = list.children[pos];
  current.setAttribute('aria-selected', 'true');
  list.setAttribute('aria-activedescendant', current.id);
  const top = current.offsetTop;
  const bottom = top + current.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  showDetail(item);
  if (updateUrl && location.hash !== '#' + tools.id) history.replaceState(history.state, '', '#' + tools.id);
}

function filter(preferred, updateUrl = true) {
  for (const button of filters.children) {
    button.setAttribute('aria-pressed', String(group === button.dataset.group));
  }
  results = lookupCodes(search.value, group);
  count.textContent = results.length === 1 && results[0].name === 'Ikke tildelt'
    ? 'Ingen registreret kode'
    : results.length + ' af ' + codes.length + ' koder';
  list.replaceChildren(...results.map(item => {
    const row = element('div');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.id = 'cb-' + item.code;
    row.dataset.family = Math.trunc(item.code / 100);
    row.append(element('strong', String(item.code)), element('span', item.name));
    return row;
  }));
  list.hidden = !results.length;
  list.scrollTop = 0;
  if (results.length) {
    select(results.find(item => item.code === preferred) ?? results[0], updateUrl);
  } else {
    selected = null;
    list.removeAttribute('aria-activedescendant');
    const reset = element('button', 'Vis alle koder');
    reset.type = 'button';
    reset.onclick = () => {
      group = search.value = '';
      filter(200);
      search.focus();
    };
    detail.replaceChildren(element('h3', 'Ingen match'), element('p', 'Prøv et andet ord eller et tal mellem 100 og 599.'), reset);
  }
}

for (const [index, title] of families.entries()) {
  const button = element('button', index ? index + 'xx' : title);
  button.type = 'button';
  button.dataset.group = index ? String(index) : '';
  button.title = title;
  button.setAttribute('aria-label', index ? index + 'xx ' + title : 'Alle statusklasser');
  button.onclick = () => {
    group = button.dataset.group;
    const numeric = /^(?:http\s+)?([1-5])(?:\d{0,2}|xx)$/i.exec(search.value.trim());
    if (numeric && numeric[1] !== group) search.value = '';
    filter();
  };
  filters.append(button);
}

search.oninput = () => {
  if (/^(?:http\s+)?[1-5](?:\d\d|xx)$/i.test(search.value.trim())) group = '';
  filter();
};
list.onclick = event => {
  const option = event.target.closest('[role=option]');
  if (option) select(results[[...list.children].indexOf(option)], true);
};

function navigate(event) {
  if (!selected) return;
  const index = results.indexOf(selected);
  const jumps = {ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: results.length - 1};
  if (event.key === 'Enter' && event.target === search) {
    event.preventDefault();
    list.focus({preventScroll: true});
    select(selected, true);
    return;
  }
  if (event.target === search && ['Home', 'End'].includes(event.key)) return;
  if (!Object.hasOwn(jumps, event.key)) return;
  event.preventDefault();
  select(results[jumps[event.key]], true);
}
list.onkeydown = search.onkeydown = navigate;

function followCode() {
  const match = location.hash.match(/^#kode-([1-5]\d\d)$/);
  if (!match) return false;
  const code = Number(match[1]);
  group = '';
  search.value = codes.some(c => c.code === code) ? '' : String(code);
  filter(code, false);
  requestAnimationFrame(() => browser.scrollIntoView({block: 'start'}));
  return true;
}
window.addEventListener('hashchange', followCode);
if (!followCode()) filter(200, false);
