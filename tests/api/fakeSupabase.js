// A tiny in-memory stand-in for the parts of the Supabase HTTP API that server.js uses
// (GoTrue /auth/v1/user and a PostgREST subset: select/insert/update with eq/neq/gt/gte/
// lt/lte/is/in/or filters, order, limit, single, the `questions(*)` embed and RPCs).
// It exists only so the Express routes can be regression-tested offline. Database rules
// themselves (RLS, RPC logic) are tested against real PostgreSQL in tests/db/.
import http from 'node:http';
import crypto from 'node:crypto';

function parseValue(raw) {
  if (raw === 'null') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

function compare(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return NaN;
  const da = Date.parse(a); const db = Date.parse(b);
  if (typeof a === 'string' && typeof b === 'string' && !Number.isNaN(da) && !Number.isNaN(db) && /\d{4}-\d{2}-\d{2}/.test(a)) return da - db;
  const na = Number(a); const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

function matchCondition(row, col, opExpr) {
  const dot = opExpr.indexOf('.');
  const op = opExpr.slice(0, dot);
  if (op === 'not') return !matchCondition(row, col, opExpr.slice(dot + 1));
  const raw = decodeURIComponent(opExpr.slice(dot + 1));
  const v = row[col];
  switch (op) {
    case 'eq': return String(v) === raw;
    case 'neq': return String(v) !== raw;
    case 'gt': return compare(v, raw) > 0;
    case 'gte': return compare(v, raw) >= 0;
    case 'lt': return compare(v, raw) < 0;
    case 'lte': return compare(v, raw) <= 0;
    case 'is': return parseValue(raw) === null ? (v === null || v === undefined) : v === parseValue(raw);
    case 'in': return raw.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(v));
    default: throw new Error(`fakeSupabase: unsupported operator ${op}`);
  }
}

function matchOr(row, expr) {
  // or=(a.eq.1,b.gte.2026-01-01T00:00:00.000Z)
  const inner = expr.replace(/^\(|\)$/g, '');
  return inner.split(',').some((part) => {
    const dot = part.indexOf('.');
    return matchCondition(row, part.slice(0, dot), part.slice(dot + 1));
  });
}

// With jwtTokens, sign-ins return JWT-shaped tokens (header.payload.sig), which the
// browser client decodes; the API tests keep the opaque `token-<id>` form.
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export function createFakeSupabase({ tables = {}, users = {}, rpc = {}, jwtTokens = false } = {}) {
  const db = { tables, users, rpc, log: [] };
  const issueToken = (user) => {
    if (!jwtTokens) return `token-${user.id}`;
    const now = Math.floor(Date.now() / 1000);
    const token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600, session_id: crypto.randomUUID() })}.sig`;
    db.users[token] = user;
    return token;
  };
  for (const name of ['ip_blacklist', 'login_logs', 'attempts']) db.tables[name] ||= [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const json = body ? JSON.parse(body) : undefined;
      db.log.push({ method: req.method, path: url.pathname, search: url.search, body: json });
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(payload === undefined ? '' : JSON.stringify(payload));
      };

      if (url.pathname === '/auth/v1/user') {
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        const user = db.users[token];
        return user ? send(200, user) : send(401, { msg: 'invalid JWT', code: 401 });
      }

      if (url.pathname === '/auth/v1/token') {
        const user = Object.values(db.users).find((u) => u.email === json?.email);
        if (!user || db.passwords?.[json.email] !== json.password) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        if (!user.email_confirmed_at) return send(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        return send(200, { access_token: issueToken(user), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
      }
      // Password recovery and confirmation resend: GoTrue answers 200 whether or not the
      // address has an account.
      if (url.pathname === '/auth/v1/recover' || url.pathname === '/auth/v1/resend') {
        db.mailRequests = [...(db.mailRequests || []), { path: url.pathname, body: json }];
        return send(200, {});
      }
      // Test-only control endpoint (browser e2e): mark an address as confirmed.
      if (url.pathname === '/__test/confirm' && req.method === 'POST') {
        const user = Object.values(db.users).find((u) => u.email === json?.email);
        if (!user) return send(404, {});
        user.email_confirmed_at = new Date().toISOString();
        return send(200, user);
      }
      // Public e-mail signup, modelled on GoTrue: with "Confirm email" on, a repeat signup
      // gets an obfuscated user (no identities) and no e-mail; with it off, a new user gets a
      // session and a repeat signup a 422 user_already_exists. db.signupError forces an error.
      if (url.pathname === '/auth/v1/signup' && req.method === 'POST') {
        const confirmEmail = db.authConfig?.confirmEmail !== false;
        db.signups ||= [];
        db.signups.push({ body: json, redirectTo: url.searchParams.get('redirect_to'), headers: req.headers });
        if (db.signupError) return send(db.signupError.status, { error_code: db.signupError.code, msg: db.signupError.msg || 'error' });
        const existing = Object.values(db.users).find((u) => u.email === json.email);
        if (existing) {
          if (!confirmEmail) return send(422, { error_code: 'user_already_exists', msg: 'User already registered' });
          return send(200, { id: crypto.randomUUID(), aud: 'authenticated', role: '', email: json.email, identities: [], user_metadata: {}, app_metadata: {} });
        }
        const user = { id: `email-user-${Object.keys(db.users).length + 1}`, aud: 'authenticated', role: 'authenticated', email: json.email,
          user_metadata: json.data || {}, app_metadata: { provider: 'email' }, identities: [{ id: 'i' }],
          email_confirmed_at: confirmEmail ? null : new Date().toISOString() };
        db.users[`token-${user.id}`] = user;
        db.passwords ||= {};
        db.passwords[json.email] = json.password;
        // what handle_new_user() does in the real database
        (db.tables.profiles ||= []).push({ id: user.id, email: user.email, full_name: json.data?.full_name || null, role: 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false });
        if (confirmEmail) { db.mailsSent = (db.mailsSent || 0) + 1; return send(200, user); }
        return send(200, { access_token: issueToken(user), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
      }
      if (url.pathname === '/auth/v1/logout') {
        db.logouts = (db.logouts || 0) + 1;
        // scope=global (supabase-js default) revokes every session of the user.
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        const user = db.users[token];
        if (jwtTokens && user) for (const [k, u] of Object.entries(db.users)) if (u.id === user.id && k.includes('.')) delete db.users[k];
        return send(204);
      }
      const adminUser = url.pathname.match(/^\/auth\/v1\/admin\/users\/([\w-]+)$/);
      if (adminUser) {
        const entry = Object.entries(db.users).find(([, u]) => u.id === adminUser[1]);
        if (!entry) return send(404, { error_code: 'user_not_found', msg: 'User not found' });
        if (req.method === 'GET') return send(200, entry[1]);
        if (req.method === 'DELETE') {
          delete db.users[entry[0]];
          if (db.passwords) delete db.passwords[entry[1].email];
          if (db.tables.profiles) db.tables.profiles = db.tables.profiles.filter((p) => p.id !== entry[1].id);
          db.deletedUsers = [...(db.deletedUsers || []), entry[1].id];
          return send(200, entry[1]);
        }
      }
      if (url.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
        // Test hook: lets a test model another request that created the same user a moment
        // earlier (a race between two first logins).
        if (db.onAdminCreateUser) db.onAdminCreateUser(json);
        if (Object.values(db.users).some((u) => u.email === json.email)) return send(422, { error_code: 'email_exists', msg: 'A user with this email address has already been registered' });
        const user = { id: `tg-user-${Object.keys(db.users).length + 1}`, aud: 'authenticated', role: 'authenticated', email: json.email, user_metadata: json.user_metadata, app_metadata: json.app_metadata || {}, email_confirmed_at: json.email_confirm ? new Date().toISOString() : null };
        db.users[`token-${user.id}`] = user;
        db.passwords ||= {};
        db.passwords[json.email] = json.password;
        return send(200, user);
      }

      // Storage: signing only. Access rules are tested against the real service in
      // tests/integration/storage.mjs.
      const sign = url.pathname.match(/^\/storage\/v1\/object\/sign\/(.+)$/);
      if (sign && req.method === 'POST') {
        const key = decodeURIComponent(sign[1]);
        if (!(db.files || new Set()).has(key)) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        return send(200, { signedURL: `/object/sign/${key}?token=signed-${json.expiresIn}` });
      }

      const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (rpcMatch) {
        const fn = db.rpc[rpcMatch[1]];
        if (db.failRpcs?.has(rpcMatch[1])) return send(500, { code: 'XX000', message: 'could not connect to server at 10.0.0.5:5432' });
        if (!fn) return send(404, { code: 'PGRST202', message: `Could not find the function public.${rpcMatch[1]}` });
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        try {
          const out = fn(json || {}, { db, user: db.users[token] || null });
          return send(200, out);
        } catch (e) {
          return send(400, { code: 'P0001', message: e.message });
        }
      }

      const tableMatch = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
      if (!tableMatch) return send(404, { message: 'not found' });
      const table = tableMatch[1];
      // Test hook: make a table fail like an unreachable or broken database.
      if (db.failTables?.has(table)) return send(500, { code: 'XX000', message: 'could not connect to server at 10.0.0.5:5432' });
      db.tables[table] ||= [];
      const rows = db.tables[table];

      const filters = [];
      let order = null; let limit = null; let select = '*';
      for (const [k, v] of url.searchParams) {
        if (k === 'select') select = v;
        else if (k === 'order') order = v;
        else if (k === 'limit') limit = Number(v);
        else if (k === 'or') filters.push((r) => matchOr(r, v));
        else if (k !== 'columns') filters.push((r) => matchCondition(r, k, v));
      }
      const matches = (r) => filters.every((f) => f(r));
      const single = (req.headers.accept || '').includes('vnd.pgrst.object');
      const project = (r) => {
        if (/questions\(/.test(select)) {
          return { ...r, questions: (db.tables.questions || []).find((q) => q.id === r.question_id) || null };
        }
        // Plain column lists are projected like PostgREST does, so a route that selects
        // only safe columns is tested as such.
        if (select !== '*' && !select.includes('(') && !select.includes('*')) {
          const cols = select.split(',').map((c) => c.trim()).filter(Boolean);
          return Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]]));
        }
        // mock_tests(...) embed through test_id, as PostgREST resolves the foreign key.
        if (/mock_tests\(/.test(select) && 'test_id' in r) {
          return { ...r, mock_tests: (db.tables.mock_tests || []).find((t) => t.id === r.test_id) || null };
        }
        return { ...r };
      };
      const respond = (list) => {
        if (single) {
          if (list.length !== 1) return send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' });
          return send(200, list[0]);
        }
        return send(200, list);
      };

      if (req.method === 'GET' || req.method === 'HEAD') {
        let list = rows.filter(matches).map(project);
        if (order) {
          const [col, dir] = order.split('.');
          list.sort((a, b) => (dir === 'desc' ? -1 : 1) * compare(a[col], b[col]));
        }
        if (limit !== null) list = list.slice(0, limit);
        return respond(list);
      }
      if (req.method === 'POST') {
        const items = Array.isArray(json) ? json : [json];
        for (const it of items) rows.push({ ...it });
        return (req.headers.prefer || '').includes('return=representation') ? respond(items) : send(201);
      }
      if (req.method === 'PATCH') {
        const updated = [];
        for (const r of rows) if (matches(r)) { Object.assign(r, json); updated.push({ ...r }); }
        return (req.headers.prefer || '').includes('return=representation') ? respond(updated) : send(204);
      }
      return send(405, { message: 'method not supported by fake' });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      db.url = `http://127.0.0.1:${server.address().port}`;
      db.close = () => new Promise((r) => server.close(r));
      resolve(db);
    });
  });
}
