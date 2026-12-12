// A deliberately local HTTP model. No user-supplied path, header or body ever leaves this module.
const collection = '/api/boeger';
const first = collection + '/1';
const editor = {Authorization: 'Bearer redaktoer'};
const jsonEditor = {...editor, 'Content-Type': 'application/json'};
const example = JSON.stringify({titel: 'Fyrtøjet', forfatter: 'H.C. Andersen'}, null, 2);

function scenario(status, label, method, path, headers = {}, body = '') {
  return {status, label, request: {method, path, headers: {Accept: 'application/json', ...headers}, body}};
}

export const scenarios = [
  scenario(200, 'Hent en bog', 'GET', first),
  scenario(201, 'Opret en bog', 'POST', collection, jsonEditor, example),
  scenario(204, 'Slet en bog', 'DELETE', first, editor),
  scenario(304, 'Genbrug et gemt svar', 'GET', first, {'If-None-Match': '"bog-1-v1-json"'}),
  scenario(307, 'Følg en omdirigering', 'GET', '/api/bog'),
  scenario(400, 'Send ugyldig JSON', 'POST', collection, jsonEditor, '{"titel":"Fyrtøjet",}'),
  scenario(401, 'Skriv uden login', 'POST', collection, {'Content-Type': 'application/json'}, example),
  scenario(403, 'Slet med læseadgang', 'DELETE', first, {Authorization: 'Bearer laeser'}),
  scenario(404, 'Find et ukendt id', 'GET', collection + '/999'),
  scenario(405, 'Slet hele samlingen', 'DELETE', collection, editor),
  scenario(406, 'Bed om en PDF', 'GET', first, {Accept: 'application/pdf'}),
  scenario(409, 'Opret en dublet', 'POST', collection, jsonEditor, '{"titel":"Den lille prins"}'),
  scenario(412, 'Gem med en gammel version', 'PATCH', first, {...jsonEditor, 'If-Match': '"bog-1-v0-json"'}, '{"titel":"Prinsen"}'),
  scenario(415, 'Send almindelig tekst', 'PUT', first, {...editor, 'Content-Type': 'text/plain'}, 'Fyrtøjet'),
  scenario(422, 'Send en tom titel', 'POST', collection, jsonEditor, '{"titel":""}'),
  scenario(429, 'Ram en kaldsgrænse', 'GET', '/api/demo/429'),
  scenario(500, 'Udløs en intern fejl', 'GET', '/api/demo/500'),
  scenario(503, 'Simulér vedligeholdelse', 'GET', '/api/demo/503')
];

const reasons = {
  200: 'OK', 201: 'Created', 204: 'No Content', 304: 'Not Modified', 307: 'Temporary Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed',
  406: 'Not Acceptable', 409: 'Conflict', 412: 'Precondition Failed', 415: 'Unsupported Media Type',
  422: 'Unprocessable Content', 429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable'
};

const formats = {
  json: 'application/json',
  xml: 'application/xml',
  text: 'text/plain'
};

// Most specific range sets the quality of each available representation (RFC 9110 §12.5.1).
function negotiate(accept = '*/*') {
  const ranges = accept.toLowerCase().split(',').map(part => {
    const [range, ...params] = part.split(';').map(value => value.trim());
    const q = Number(params.find(p => p.startsWith('q='))?.slice(2) ?? 1);
    return {range, q: q >= 0 && q <= 1 ? q : 0};
  });
  let selected, best = 0;
  for (const [format, type] of Object.entries(formats)) {
    const family = type.split('/')[0] + '/*';
    const match = [type, family, '*/*'].map(pattern => ranges.find(r => r.range === pattern)).find(Boolean);
    if (match?.q > best) {
      selected = format;
      best = match.q;
    }
  }
  return selected;
}

function xml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function serialize(resource, format) {
  const list = Array.isArray(resource);
  const books = list ? resource : [resource];
  if (format === 'json') return JSON.stringify(resource, null, 2);
  if (format === 'text') return books.map(b => b.id + '. ' + b.titel + (b.forfatter ? ' (' + b.forfatter + ')' : '')).join('\n');
  const records = books.map(b => '<bog><id>' + b.id + '</id><titel>' + xml(b.titel) +
    '</titel><forfatter>' + xml(b.forfatter) + '</forfatter></bog>');
  return list ? '<boeger>\n  ' + records.join('\n  ') + '\n</boeger>' : records[0];
}

function matches(value, etag, weak = false) {
  return value === '*' || value.split(',').some(entry => {
    const candidate = entry.trim();
    return (weak ? candidate.replace(/^W\//, '') : candidate) === etag;
  });
}

// Keep each pupil's sandbox independent. Select a fresh engine to replay a scenario from its starting state.
export function createEngine() {
  const books = new Map([
    [1, {id: 1, titel: 'Den lille prins', forfatter: 'Antoine de Saint-Exupéry'}],
    [2, {id: 2, titel: 'Snedronningen', forfatter: 'H.C. Andersen'}]
  ]);
  const versions = new Map([[1, 1], [2, 1]]);
  let nextId = 3;
  let revision = 1;

  function send({method = 'GET', path = collection, headers = {}, body = ''} = {}) {
    const fields = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
    const route = path.split('?')[0];
    const read = method === 'GET' || method === 'HEAD';
    let database = false;

    function respond(status, explanation, action, extra = {}, content = '', type = '') {
      const headers = {Date: new Date().toUTCString(), ...extra};
      if (type) headers['Content-Type'] = type;
      if (status !== 204 && status !== 304) headers['Content-Length'] = String(new TextEncoder().encode(content).length);
      return {status, reason: reasons[status], headers, body: method === 'HEAD' ? '' : content, explanation, action, database};
    }

    function problem(status, explanation, action, extra = {}) {
      const details = {type: 'about:blank', title: reasons[status], status, detail: explanation};
      return respond(status, explanation, action, {'Cache-Control': 'no-store', ...extra},
        JSON.stringify(details, null, 2), 'application/problem+json');
    }

    if (route === '/api/bog') return respond(307, 'Den midlertidige adresse står i Location.',
      'Brug adressen fra Location og behold både metode og eventuel body.', {Location: first});
    if (route === '/api/demo/429') return problem(429, 'Simulatoren viser en overskredet kaldsgrænse.',
      'Retry-After angiver 30 sekunders ventetid. Denne demorute svarer altid med 429.', {'Retry-After': '30'});
    if (route === '/api/demo/500') return problem(500, 'Simulatoren viser en uventet fejl under behandlingen af kaldet.',
      'Undersøg serverens log. Kontrollér om en ændring blev gemt, før du prøver igen.');
    if (route === '/api/demo/503') return problem(503, 'Simulatoren viser en tjeneste under vedligeholdelse.',
      'Vent 60 sekunder før et nyt GET-kald. Denne demorute svarer altid med 503.', {'Retry-After': '60'});

    const item = /^\/api\/boeger\/(\d+)$/.exec(route);
    if (!item && route !== collection) return problem(404, 'Stien findes ikke i bog-API’et.',
      'Prøv /api/boeger eller /api/boeger/1.');
    const allowed = item ? ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] : ['GET', 'HEAD', 'POST', 'OPTIONS'];
    const Allow = allowed.join(', ');
    if (!allowed.includes(method)) return problem(405, 'Stien findes, men denne metode er ikke tilladt på den.',
      'Se Allow i svaret. POST bruges på samlingen og DELETE på én bog.', {Allow});
    if (method === 'OPTIONS') return respond(204, 'Serveren oplyser de tilladte metoder uden at læse bøgerne.',
      'Se Allow. En browsers CORS-tjek kræver også særlige Access-Control-headere.', {Allow});

    if (!read) {
      const token = /^Bearer +([^ ]+)$/i.exec(fields.authorization)?.[1];
      if (token === 'laeser') return problem(403, 'Brugeren er kendt og har kun læseadgang.',
        'Vælg en bruger med skriverettigheder. I simulatoren hedder den Bearer redaktoer.');
      if (token !== 'redaktoer') return problem(401, 'Der mangler gyldige loginoplysninger til at skrive.',
        'Sæt Authorization til Bearer redaktoer i simulatoren. Brug aldrig en rigtig nøgle her.',
        {'WWW-Authenticate': 'Bearer realm="bog-api"'});
    }

    const format = negotiate(fields.accept);
    if (!format && method !== 'DELETE') return problem(406, 'Ingen af de ønskede svarformater i Accept er tilgængelige.',
      'Vælg application/json, application/xml eller text/plain som Accept.', {Vary: 'Accept'});

    let changes;
    if (!read && method !== 'DELETE') {
      if (fields['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return problem(415, 'Bog-API’et kan kun læse ændringer i JSON.',
          'Sæt Content-Type til application/json og send et JSON-objekt. Accept styrer svaret.');
      }
      try { changes = JSON.parse(body); }
      catch { return problem(400, 'Serveren kunne ikke læse body som JSON.',
        'Brug dobbelte anførselstegn om nøgler og tekst. Fjern eventuelle ekstra kommaer.'); }
      const invalid = !changes || typeof changes !== 'object' || Array.isArray(changes) ||
        !Object.keys(changes).length || Object.keys(changes).some(key => !['titel', 'forfatter'].includes(key)) ||
        (method !== 'PATCH' && !Object.hasOwn(changes, 'titel')) ||
        Object.values(changes).some(v => typeof v !== 'string' || !v.trim() || /[\u0000-\u001f]/.test(v));
      if (invalid) return problem(422, 'JSON kan læses, men indholdet følger ikke bogens regler.',
        'POST og PUT kræver en titel. PATCH ændrer titel eller forfatter. Brug tekst med indhold og udelad id.');
    }

    database = true;
    const id = item ? Number(item[1]) : null;
    const current = books.get(id);
    if (item && !current) return problem(404, 'Ingen bog har dette id i den lokale samling.',
      'Brug GET /api/boeger for at se de id’er, der findes nu.');
    if (changes?.titel && [...books.values()].some(b => b.id !== id && b.titel.toLowerCase() === changes.titel.trim().toLowerCase())) {
      return problem(409, 'En anden bog har allerede denne titel. Simulatoren kræver unikke titler.',
        'Hent listen, vælg en ny titel eller ret den eksisterende bog med PATCH.');
    }

    const tag = item ? 'bog-' + id + '-v' + versions.get(id) : 'boeger-v' + revision;
    const ETag = '"' + tag + '-' + (format || 'json') + '"';
    const cache = {ETag, Vary: 'Accept', 'Cache-Control': 'private, no-cache'};
    const unchanged = fields['if-none-match'] && matches(fields['if-none-match'], ETag, true);
    if ((fields['if-match'] && !matches(fields['if-match'], ETag)) || (!read && unchanged)) {
      return problem(412, 'Betingelsen for at udføre kaldet er ikke længere opfyldt.',
        'Hent bogen igen med samme Accept, sammenlign ændringerne og brug den aktuelle ETag i If-Match.');
    }
    if (read && unchanged) return respond(304, 'If-None-Match passer til den valgte version.',
      'Genbrug din gemte body. Der er intet nyt indhold at afkode i dette svar.', cache);

    const type = formats[format] + (format === 'text' ? '; charset=utf-8' : '');
    if (read) {
      const resource = item ? current : [...books.values()];
      return respond(200, method === 'HEAD' ? 'HEAD giver metadata for det tilsvarende GET-kald uden body.' :
        'Serveren fandt data og valgte formatet ud fra Accept.',
        method === 'HEAD' ? 'Se størrelsen i bytes i Content-Length. Brug GET for at hente indholdet.' :
        'Læs Content-Type før du afkoder. Prøv den returnerede ETag i If-None-Match.',
        cache, serialize(resource, format), type);
    }
    if (method === 'DELETE') {
      books.delete(id);
      versions.delete(id);
      revision++;
      return respond(204, 'Bogen er slettet. Et vellykket svar kan godt være tomt.',
        'Undlad at læse JSON. Gentag DELETE og se, at tilstanden er den samme, selv om du nu får 404.');
    }
    const created = method === 'POST';
    const book = {id: created ? nextId++ : id, titel: changes.titel?.trim() ?? current.titel,
      forfatter: changes.forfatter?.trim() ?? (method === 'PATCH' ? current.forfatter : '')};
    if (book.titel !== current?.titel || book.forfatter !== current?.forfatter) {
      books.set(book.id, book);
      versions.set(book.id, (versions.get(book.id) ?? 0) + 1);
      revision++;
    }
    if (created) return respond(201, 'Serveren har tildelt den nye bog et id.',
      'Kopiér Location til stien og hent bogen med GET.', {Location: collection + '/' + book.id, Vary: 'Accept'},
      serialize(book, format), type);
    // PUT transforms the submitted representation, so fetch a fresh validator via GET (RFC 9110 §9.3.4).
    return respond(200, method === 'PATCH' ? 'Kun de angivne felter blev ændret.' :
      'Bogfelterne blev erstattet. En udeladt forfatter bliver til tom tekst.',
      'Hent bogen med GET for at se den gemte version og dens ETag.', {Vary: 'Accept'}, serialize(book, format), type);
  }

  return {send};
}
