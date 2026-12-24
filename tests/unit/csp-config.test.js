// SEC-11: vercel.json serves, next to the enforced CSP, a Report-Only policy without
// 'unsafe-inline' in script-src, so violations can be observed in production before the
// enforced policy is tightened (docs/security-remediation/03-ARCHITECTURE-CHANGES.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const vercel = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
const headers = vercel.headers.find((h) => h.source === '/((?!api/).*)').headers;
const get = (k) => headers.find((h) => h.key === k)?.value;
const directive = (csp, name) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(name + ' '));

test('the enforced CSP is still present and blocks plugins and framing', () => {
  const csp = get('Content-Security-Policy');
  assert.ok(csp);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
});

// The exam paper is shown from a blob: URL (src/pages/ExamArena/ExamPdf.jsx). Outside hosts
// stay out of frame-src, so nothing else can be framed for it.
test('the CSP lets the exam PDF be framed, and no storage host', () => {
  for (const name of ['Content-Security-Policy', 'Content-Security-Policy-Report-Only']) {
    const frames = directive(get(name), 'frame-src').split(' ').slice(1);
    assert.ok(frames.includes('blob:'), name);
    assert.ok(!frames.some((f) => /supabase|\*|^https?:$|^data:$/.test(f)), name);
  }
  const src = (p) => fs.readFileSync(new URL(`../../src/pages/${p}`, import.meta.url), 'utf8');
  assert.doesNotMatch(src('ExamArena/ExamLayout.jsx'), /src=\{testInfo\.pdf_url\}/);
  assert.match(src('ExamArena/ExamPdf.jsx'), /type: 'application\/pdf'/);
});

test('a Report-Only CSP without unsafe-inline/unsafe-eval scripts is served', () => {
  const ro = get('Content-Security-Policy-Report-Only');
  assert.ok(ro, 'Report-Only header missing');
  const scriptSrc = directive(ro, 'script-src');
  assert.doesNotMatch(scriptSrc, /'unsafe-inline'|'unsafe-eval'/);
  assert.match(scriptSrc, /https:\/\/telegram\.org/);
  assert.match(scriptSrc, /https:\/\/challenges\.cloudflare\.com/);
  // otherwise identical to the enforced policy
  assert.equal(ro, get('Content-Security-Policy').replace("script-src 'self' 'unsafe-inline' ", "script-src 'self' "));
});

test('index.html has no inline scripts or inline event handlers (needed to drop unsafe-inline)', () => {
  const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(m[1], /\bsrc=/, 'inline <script> found');
    assert.equal(m[2].trim(), '');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
});
