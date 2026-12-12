import assert from 'node:assert/strict';
import test from 'node:test';
import {codes, lookupCodes} from '../../web/public/teori/http/codes-data.js';
import {scenarios} from '../../web/public/teori/http/engine.js';

const find = (value, group) => lookupCodes(value, group).map(item => item.code);
const range = (start, end) => Array.from({length: end - start + 1}, (_, i) => start + i);

test('the 2026-12-08 IANA snapshot includes reserved, retired and temporary codes', () => {
  assert.deepEqual(find(), [
    ...range(100, 104), ...range(200, 208), 226, ...range(300, 308),
    ...range(400, 418), ...range(421, 426), 428, 429, 431, 451,
    ...range(500, 508), 510, 511
  ]);
  assert.match(lookupCodes('104')[0].note, /13. november 2027/);
  for (const {status} of scenarios) assert.ok(codes.some(c => c.code === status), status);
  for (const item of codes) {
    for (const field of ['meaning', 'example', 'action']) assert.ok(item[field], item.code + ' ' + field);
    assert.ok(item.source.label);
    assert.match(item.source.href, /^https:\/\/www\.(rfc-editor|ietf)\.org\/.*#section-/);
    assert.deepEqual(find(String(item.code)), [item.code]);
  }
});

test('filter on the actual class and search Danish, English or a combination', () => {
  for (const family of [1, 2, 3, 4, 5]) {
    const expected = codes.map(c => c.code).filter(n => Math.trunc(n / 100) === family);
    assert.deepEqual(find('', String(family)), expected);
    assert.deepEqual(find(family + 'XX'), expected);
  }
  assert.deepEqual(find(' HTTP 404 '), [404]);
  assert.deepEqual(find('404', '2'), []);
  assert.deepEqual(find('4xx wWw-Authenticate'), [401]);
  assert.deepEqual(find('Not Found'), [404]);
  assert.deepEqual(find('teapot'), [418]);
  assert.ok(find('adgang').includes(403));
  assert.ok(find('omdirigering').includes(307));
  assert.deepEqual(find('en streng der aldrig vil matche'), []);
});

test('distinguish unassigned numbers from entries and values outside HTTP', () => {
  for (const n of [105, 227, 309, 427, 430, 499, 509, 599]) {
    const result = lookupCodes(String(n));
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'Ikke tildelt');
    assert.equal(result[0].code, n);
    assert.ok(result[0].example.includes(String(Math.trunc(n / 100) * 100)));
  }
  for (const value of ['000', '099', '600', '999', '123456789']) assert.deepEqual(find(value), []);
  assert.equal(codes.length, 64);
});
