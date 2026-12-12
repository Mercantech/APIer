import test from 'node:test';
import assert from 'node:assert/strict';
import {createEngine, scenarios} from '../../web/public/teori/http/engine.js';

const path = '/api/boeger/1';
const headers = {authorization: 'Bearer redaktoer', 'content-type': 'application/json; charset=utf-8'};
const request = status => scenarios.find(s => s.status === status).request;

test('all presets demonstrate exactly their advertised status, including empty and problem responses', () => {
  assert.deepEqual(scenarios.map(s => s.status), [200, 201, 204, 304, 307, 400, 401, 403, 404, 405, 406, 409, 412, 415, 422, 429, 500, 503]);
  for (const {status, request} of scenarios) {
    const res = createEngine().send(request);
    assert.equal(res.status, status);
    assert.ok(res.reason && res.explanation && res.action);
    assert.equal(typeof res.database, 'boolean');
    if (status === 204 || status === 304) {
      assert.equal(res.body, '');
      assert.equal(res.headers['Content-Length'], undefined);
      assert.equal(res.headers['Content-Type'], undefined);
    } else {
      assert.equal(res.headers['Content-Length'], String(Buffer.byteLength(res.body)));
    }
    if (status >= 400) {
      assert.equal(res.headers['Content-Type'], 'application/problem+json');
      assert.equal(JSON.parse(res.body).status, status);
    }
  }
});

test('POST assigns an address, duplicate submission conflicts and DELETE has an idempotent effect', () => {
  const {send} = createEngine();
  const prior = send().headers.ETag;
  const created = send(request(201));
  assert.equal(send(request(201)).status, 409);
  assert.notEqual(send().headers.ETag, prior);
  const path = created.headers.Location;
  assert.equal(send({path}).body, created.body);
  assert.equal(createEngine().send({path}).status, 404);
  assert.equal(send({method:'DELETE', path, headers}).status, 204);
  assert.equal(send({method:'DELETE', path, headers}).status, 404);
  assert.equal(send({path}).status, 404);
});

test('HEAD has GET metadata without a body, including in an error response', () => {
  const {send} = createEngine();
  for (const route of [path, '/api/ukendt']) {
    const get = send({path:route});
    const head = send({path:route, method:'HEAD'});
    assert.equal(head.status, get.status);
    assert.equal(head.body, '');
    for (const key of ['Content-Type', 'Content-Length', 'ETag']) assert.equal(head.headers[key], get.headers[key]);
  }
});

test('PATCH merges fields, PUT replaces omitted fields, repeating a PUT preserves the stored version', () => {
  const {send} = createEngine();
  const body = '{"titel":"Dronningen"}';
  const patch = send({method:'PATCH', path, headers, body});
  assert.equal(JSON.parse(patch.body).forfatter, 'Antoine de Saint-Exupéry');
  const put = {method:'PUT', path, headers, body};
  const replaced = send(put);
  assert.equal(JSON.parse(replaced.body).forfatter, '');
  assert.equal(replaced.headers.ETag, undefined);
  const tag = send({path}).headers.ETag;
  assert.equal(send(put).status, 200);
  assert.equal(send({path}).headers.ETag, tag);
});

test('cache validation accepts weak comparison, If-Match requires a current strong validator', () => {
  const {send} = createEngine();
  const ETag = send({path}).headers.ETag;
  const cached = send({path, headers:{'if-none-match': '"old", W/' + ETag}});
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.ETag, ETag);
  assert.equal(cached.headers.Vary, 'Accept');
  const patch = (key, value) => send({method:'PATCH', path, headers:{...headers, [key]:value}, body:'{"titel":"En ny titel"}'});
  assert.equal(patch('If-Match', 'W/' + ETag).status, 412);
  assert.equal(patch('If-None-Match', '*').status, 412);
  assert.equal(patch('IF-MATCH', ETag).status, 200);
  assert.equal(patch('If-Match', ETag).status, 412);
  assert.equal(send(request(304)).status, 200);
});

test('content negotiation weighs alternatives and distinguishes XML, text and JSON representations', () => {
  const {send} = createEngine();
  send({path, method:'PATCH', headers, body:'{"titel":"<sol> & måne"}'});
  const get = accept => send({path, headers:{accept}});
  const json = get('*/*');
  const xml = get('application/json;q=0.1, application/xml');
  assert.match(xml.body, /&lt;sol&gt; &amp; måne/);
  assert.equal(xml.headers['Content-Type'], 'application/xml');
  assert.notEqual(json.headers.ETag, xml.headers.ETag);
  const text = get('application/*;q=0, */*;q=0.8');
  assert.match(text.body, /<sol> & måne/);
  assert.equal(text.headers['Content-Length'], String(Buffer.byteLength(text.body)));
  assert.equal(get('image/png, */*;q=0').status, 406);
});

test('failed writes do not mutate data and protocol headers guide recovery', () => {
  const {send} = createEngine();
  const before = send().body;
  for (const code of [400, 401, 403, 405, 409, 412, 415, 422]) assert.equal(send(request(code)).status, code);
  const unsupported = send({...request(201), headers:{...headers, Accept:'image/png'}});
  assert.equal(unsupported.status, 406);
  assert.equal(send().body, before);
  assert.match(send(request(401)).headers['WWW-Authenticate'], /^Bearer /);
  const options = send({method:'OPTIONS'});
  assert.equal(options.headers.Allow, send(request(405)).headers.Allow);
  assert.ok(!options.headers.Allow.includes('DELETE'));
  assert.equal(options.database, false);
  assert.equal(send(request(307)).headers.Location, path);
  for (const status of [429, 503]) assert.ok(Number(send(request(status)).headers['Retry-After']) > 0);
});
