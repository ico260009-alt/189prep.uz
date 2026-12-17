// A tiny in-memory stand-in for the parts of the Supabase HTTP API that server.js uses
// (GoTrue /auth/v1/user and a PostgREST subset: select/insert/update with eq/neq/gt/gte/
// lt/lte/is/in/or filters, order, limit, single, the `questions(*)` embed and RPCs).
// It exists only so the Express routes can be regression-tested offline. Database rules
// themselves (RLS, RPC logic) are tested against real PostgreSQL in tests/db/.
import http from 'node:http';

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

export function createFakeSupabase({ tables = {}, users = {}, rpc = {} } = {}) {
  const db = { tables, users, rpc, log: [] };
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
        return send(200, { access_token: `token-${user.id}`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
      }
      if (url.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
        const user = { id: `tg-user-${Object.keys(db.users).length + 1}`, aud: 'authenticated', role: 'authenticated', email: json.email, user_metadata: json.user_metadata };
        db.users[`token-${user.id}`] = user;
        db.passwords ||= {};
        db.passwords[json.email] = json.password;
        return send(200, user);
      }

      const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (rpcMatch) {
        const fn = db.rpc[rpcMatch[1]];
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
        if (/questions\(\*\)/.test(select)) {
          return { ...r, questions: (db.tables.questions || []).find((q) => q.id === r.question_id) || null };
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
