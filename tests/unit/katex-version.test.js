// katex < 0.18.2 has a known advisory (GHSA-238p, npm audit "low"). The upgrade must keep
// MathText's use of renderToString working and must not allow javascript: links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import katex from 'katex';

const require = createRequire(import.meta.url);
const { version } = require('katex/package.json');

test('katex is at a patched version (>= 0.18.2)', () => {
  const [maj, min, patch] = version.split('.').map(Number);
  assert.ok(maj > 0 || min > 18 || (min === 18 && patch >= 2), `katex ${version}`);
});

test('MathText rendering still works and untrusted links are not emitted', () => {
  const html = katex.renderToString('\\frac{3}{4} + x^2', { displayMode: false, throwOnError: false });
  assert.match(html, /class="katex"/);
  assert.match(html, /mfrac/);
  const link = katex.renderToString('\\href{javascript:alert(1)}{x}', { throwOnError: false });
  assert.doesNotMatch(link, /href="javascript:/);
});
