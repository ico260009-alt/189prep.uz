// A local Supabase for tests: throwaway PostgreSQL with every real migration (tests/db/pg.js),
// the real PostgREST in front of it, and a small sign-in stub. Unlike tests/api/fakeSupabase.js
// nothing about the database is imitated: grants, RLS, functions and the 1,000-row limit apply.
//
// PostgREST is not part of this repository. Set POSTGREST_BIN to a binary from
// https://github.com/PostgREST/postgrest/releases (v14 used); POSTGREST_BIN missing: canRun is
// false and the suites that need it are skipped.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { PG_BIN, startPostgres, applyMigrations } from '../db/pg.js';

export const POSTGREST_BIN = process.env.POSTGREST_BIN && fs.existsSync(process.env.POSTGREST_BIN) ? process.env.POSTGREST_BIN : null;
export const canRun = !!(PG_BIN && POSTGREST_BIN);
export const PASSWORD = 'Test-12345';

const SECRET = 'local-test-secret-local-test-secret-0123';
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function sign(claims) {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`;
  return `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}
const verify = (token) => {
  const [h, p, sig] = String(token).split('.');
  if (!sig || crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== sig) return null;
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
};
const sql = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

const freePort = () => new Promise((resolve) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export async function startLocalStack({ port = 0 } = {}) {
  const db = startPostgres();
  let child;
  try {
    applyMigrations(db);
    const restPort = await freePort(); const adminPort = await freePort();
    child = spawn(POSTGREST_BIN, [], { stdio: ['ignore', 'ignore', 'pipe'], env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: `postgresql://postgres@/postgres?host=${encodeURIComponent(db.socketDir)}&port=${db.port}`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_DB_MAX_ROWS: '1000',
      PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(restPort), PGRST_ADMIN_SERVER_PORT: String(adminPort), PGRST_DB_POOL: '10',
    } });
    let log = ''; child.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
    for (let i = 0; ; i++) {
      const ok = await fetch(`http://127.0.0.1:${adminPort}/ready`).then((r) => r.ok, () => false);
      if (ok) break;
      if (i > 100) throw new Error(`PostgREST did not start: ${log}`);
      await new Promise((r) => { setTimeout(r, 100); });
    }

    const users = new Map(); // email -> GoTrue user
    const exp = () => Math.floor(Date.now() / 1000) + 6 * 3600;
    const tokenFor = (user) => sign({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: exp(), session_id: crypto.randomUUID() });
    const createUser = ({ id = crypto.randomUUID(), email, name = '' }) => {
      db.psql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (${sql(id)}, ${sql(email)}, ${sql(JSON.stringify({ full_name: name }))}::jsonb);`);
      const user = { id, email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: new Date().toISOString(), created_at: new Date().toISOString(),
        app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: { full_name: name }, identities: [{ id, provider: 'email' }] };
      users.set(email, user);
      return user;
    };
    const session = (user) => ({ access_token: tokenFor(user), token_type: 'bearer', expires_in: 21600, expires_at: exp(), refresh_token: `r-${user.id}`, user });

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer', 'Access-Control-Allow-Methods': '*' };
      const send = (status, body) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
      if (req.method === 'OPTIONS' && url.pathname.startsWith('/auth/')) { res.writeHead(204, cors); return res.end(); }
      if (url.pathname.startsWith('/rest/v1/')) {
        const headers = { ...req.headers, host: `127.0.0.1:${restPort}` };
        // Supabase's gateway: a request without a user token runs as the role of its key.
        const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
        if (!bearer || bearer.split('.').length !== 3) delete headers.authorization;
        const up = http.request({ host: '127.0.0.1', port: restPort, method: req.method, path: url.pathname.slice('/rest/v1'.length) + url.search, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        up.on('error', () => { if (!res.headersSent) send(502, { message: 'PostgREST unavailable' }); });
        return req.pipe(up);
      }
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const json = raw ? JSON.parse(raw) : {};
        if (url.pathname === '/auth/v1/user') {
          const claims = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
          const user = claims && [...users.values()].find((u) => u.id === claims.sub);
          return user ? send(200, user) : send(401, { msg: 'invalid JWT', code: 401 });
        }
        if (url.pathname === '/auth/v1/token') {
          if (url.searchParams.get('grant_type') === 'refresh_token') {
            const user = [...users.values()].find((u) => `r-${u.id}` === json.refresh_token);
            return user ? send(200, session(user)) : send(400, { error: 'invalid_grant' });
          }
          const user = users.get(json.email);
          return user && json.password === (user.password || PASSWORD) ? send(200, session(user)) : send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        }
        if (url.pathname === '/auth/v1/signup') {
          if (users.has(json.email)) return send(422, { error_code: 'user_already_exists', msg: 'User already registered' });
          const user = createUser({ email: json.email, name: json.data?.full_name });
          user.password = json.password;
          return send(200, session(user));
        }
        if (url.pathname === '/auth/v1/logout') return send(204);
        return send(404, { msg: 'not in the local stack' });
      });
    });
    await new Promise((r) => { server.listen(port, '127.0.0.1', r); });
    // Whatever ends the process (a crash, vite's own signal handler), nothing stays running.
    let running = true;
    const stopNow = () => { if (running) { running = false; child.kill(); db.stop(); } };
    process.once('exit', stopNow);
    const stop = async () => { server.closeAllConnections?.(); await new Promise((r) => { server.close(r); }); stopNow(); };
    return {
      db, stop, createUser, tokenFor, sql, users,
      url: `http://127.0.0.1:${server.address().port}`,
      anonKey: sign({ role: 'anon', exp: exp() }), serviceKey: sign({ role: 'service_role', exp: exp() }),
    };
  } catch (err) { child?.kill(); db.stop(); throw err; }
}

// The real Express API against a local stack. Call once per process (server.js reads its
// settings when it is imported).
export async function startApi(stack, { port = 0, env = {} } = {}) {
  for (const k of ['REDIS_URL', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'GROQ_MODEL', 'TURNSTILE_SECRET_KEY', 'VERCEL']) delete process.env[k];
  Object.assign(process.env, { VITE_SUPABASE_URL: stack.url, VITE_SUPABASE_PUBLISHABLE_KEY: stack.anonKey, SUPABASE_SECRET_KEY: stack.serviceKey, NODE_ENV: 'production', ...env });
  const { default: app } = await import('../../server.js');
  const server = await new Promise((r) => { const s = app.listen(port, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const as = (user) => async (method, path, body) => {
    const res = await fetch(url + path, { method, headers: { Authorization: `Bearer ${user.token ||= stack.tokenFor(user)}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { url, as, stop: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
