// Startup-configuration regression tests (audit SEC-15, SEC-21). server.js reads its
// configuration once at import, so each case runs it in a child process with its own
// environment, against the in-memory Supabase fake.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createFakeSupabase } from './fakeSupabase.js';

const SERVER = fileURLToPath(new URL('../../server.js', import.meta.url));
let fake;

before(async () => { fake = await createFakeSupabase({ users: {} }); });
after(async () => { await fake.close(); });

// Starts server.js with `env`, runs `requests` against it inside the child, returns results.
function runServer(env, requests) {
  const script = `
    const { default: app } = await import(${JSON.stringify(SERVER)});
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    const out = [];
    for (const r of ${JSON.stringify(requests)}) {
      const res = await fetch(base + r.path, { method: r.method || 'GET', headers: { 'Content-Type': 'application/json', ...(r.headers || {}) }, body: r.method === 'POST' ? '{}' : undefined });
      let body = null; try { body = await res.json(); } catch {}
      out.push({ status: res.status, body, acao: res.headers.get('access-control-allow-origin') });
    }
    server.close();
    process.stdout.write('RESULT' + JSON.stringify(out));
    process.exit(0);
  `;
  const childEnv = { PATH: process.env.PATH, VITE_SUPABASE_URL: fake.url, VITE_SUPABASE_PUBLISHABLE_KEY: 'anon-key', ...env };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: childEnv });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', () => {
      const i = stdout.indexOf('RESULT');
      if (i < 0) return reject(new Error('child failed: ' + stderr.slice(0, 2000)));
      resolve({ results: JSON.parse(stdout.slice(i + 6)), stderr: stdout.slice(0, i) + stderr });
    });
  });
}

test('SEC-15: deployed without SUPABASE_SECRET_KEY the API fails closed (503), health reports it', async () => {
  const { results, stderr } = await runServer({ NODE_ENV: 'production' }, [
    { path: '/api/health' },
    { path: '/api/start-exam', method: 'POST' },
    { path: '/api/check-answer', method: 'POST' },
    { path: '/api/auth/register', method: 'POST' },
  ]);
  assert.equal(results[0].status, 503);
  assert.equal(results[0].body.config, 'error');
  for (const r of results.slice(1)) assert.equal(r.status, 503, JSON.stringify(r));
  assert.match(stderr, /SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(stderr, /anon-key/);
});

test('SEC-15: with the key set, the same deployment serves requests (no false alarm)', async () => {
  const { results } = await runServer({ NODE_ENV: 'production', SUPABASE_SECRET_KEY: 'service-key' }, [
    { path: '/api/health' },
    { path: '/api/start-exam', method: 'POST' },
  ]);
  assert.equal(results[0].status, 200, JSON.stringify(results[0]));
  assert.equal(results[1].status, 401); // reaches the route; needs a login
});

test('SEC-21: in local development, localhost is allowed but other origins are not', async () => {
  const { results } = await runServer({ NODE_ENV: 'development', PORT: '0', SUPABASE_SECRET_KEY: 'service-key' }, [
    { path: '/api/health', headers: { Origin: 'http://localhost:5173' } },
    { path: '/api/health', headers: { Origin: 'https://evil.example' } },
    { path: '/api/health', headers: { Origin: 'http://localhost.evil.example' } },
  ]);
  assert.equal(results[0].acao, 'http://localhost:5173');
  assert.equal(results[1].acao, null);
  assert.equal(results[2].acao, null);
});

test('SEC-21: on a Vercel deployment, localhost gets no CORS grant even if NODE_ENV is unset', async () => {
  const { results } = await runServer({ VERCEL: '1', NODE_ENV: 'production', SUPABASE_SECRET_KEY: 'service-key' }, [
    { path: '/api/health', headers: { Origin: 'http://localhost:5173' } },
  ]);
  assert.equal(results[0].acao, null);
});

test('P0.1: without a Supabase project the API refuses to serve and contacts no project', async () => {
  for (const missing of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY']) {
    const { results, stderr } = await runServer({ NODE_ENV: 'production', SUPABASE_SECRET_KEY: 'service-key', [missing]: '' }, [
      { path: '/api/health' }, { path: '/api/start-exam', method: 'POST' },
    ]);
    assert.deepEqual(results.map((r) => r.status), [503, 503], missing);
    assert.match(stderr, new RegExp(missing));
    assert.doesNotMatch(stderr, /service-key/);
  }
});
