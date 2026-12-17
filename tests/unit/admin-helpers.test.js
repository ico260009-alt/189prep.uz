import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../../src/pages/Admin/csv.js';

test('csv quotes cells, doubles quotes and starts with a BOM', () => {
  const csv = toCsv(['a', 'b'], [['x"y', null]]);
  assert.equal(csv, '\ufeff"a","b"\r\n"x""y",""');
});

test('csv neutralises spreadsheet formulas', () => {
  const csv = toCsv(['name'], [['=HYPERLINK("x")'], ['+1'], ['-2'], ['@cmd'], ['ok']]);
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /"'\+1"/);
  assert.match(csv, /"'-2"/);
  assert.match(csv, /"'@cmd"/);
  assert.match(csv, /"ok"/);
});

import { isValidIp } from '../../src/pages/Admin/validate.js';

test('ip validation accepts IPv4 and IPv6, rejects the rest', () => {
  for (const ok of ['203.0.113.7', '0.0.0.0', '255.255.255.255', '2001:db8::1', '::1']) assert.ok(isValidIp(ok), ok);
  for (const bad of ['256.1.1.1', '1.2.3', 'abc', 'deadbeef', '1.2.3.4/24', '']) assert.ok(!isValidIp(bad), bad);
});

import { toLocalInput, fromLocalInput } from '../../src/pages/Admin/validate.js';

test('datetime-local values round-trip through UTC in the local zone', () => {
  const iso = fromLocalInput('2027-01-10T09:00');
  assert.equal(new Date(iso).getHours(), 9);
  assert.equal(toLocalInput(iso), '2027-01-10T09:00');
  assert.equal(fromLocalInput(''), null);
  assert.equal(toLocalInput(null), '');
});

test('in Tashkent, 09:00 local is stored as 04:00Z', () => {
  const { execFileSync } = require('node:child_process');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import('" + new URL('../../src/pages/Admin/validate.js', import.meta.url).href + "').then(m => process.stdout.write(m.fromLocalInput('2027-01-10T09:00')))"],
    { env: { ...process.env, TZ: 'Asia/Tashkent' } }).toString();
  assert.equal(out, '2027-01-10T04:00:00.000Z');
});
