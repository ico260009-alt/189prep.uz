// The whole app locally for browser tests: PostgreSQL + PostgREST + sign-in stub, the real API
// and the web app, with the students of tests/support/learningSeed.mjs.
//
//   POSTGREST_BIN=/path/to/postgrest WEB_PORT=5173 node tests/e2e/learning_stack.mjs
//   sign in at http://localhost:5173 with premium@test.local / Test-12345
//
// AI_MOCK=1 answers AI requests from a local stand-in for the provider (tests only).
// POST http://127.0.0.1:$CONTROL_PORT/sql runs SQL in the throwaway database (move a date, end a
// subscription) and returns its rows.
import http from 'node:http';
import { createServer } from 'vite';
import { canRun, startLocalStack, startApi, PASSWORD } from '../support/localStack.mjs';
import { seedBank, seedStudents } from '../support/learningSeed.mjs';

if (!canRun) { console.error('PostgreSQL server binaries and POSTGREST_BIN are needed.'); process.exit(1); }
const WEB_PORT = Number(process.env.WEB_PORT || 5173);
const stack = await startLocalStack();
seedBank(stack);
const users = seedStudents(stack);

if (process.env.AI_MOCK) {
  const { installAiMock } = await import('../support/aiMock.mjs');
  installAiMock();
}
const api = await startApi(stack, { env: process.env.AI_MOCK ? { GROQ_API_KEY: 'test-only' } : {} });
const control = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => { const r = stack.db.tryPsql(body); res.writeHead(r.ok ? 200 : 400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r.ok ? r.out : { error: r.err })); });
});
await new Promise((r) => { control.listen(Number(process.env.CONTROL_PORT || 0), '127.0.0.1', r); });

const web = await createServer({ configFile: 'vite.config.js', cacheDir: `node_modules/.vite-${WEB_PORT}`, server: { port: WEB_PORT, strictPort: true, hmr: false, proxy: { '/api': api.url } } });
await web.listen();
console.log(JSON.stringify({ web: `http://localhost:${WEB_PORT}`, api: api.url, supabase: stack.url, control: `http://127.0.0.1:${control.address().port}/sql`, password: PASSWORD, students: Object.fromEntries(Object.entries(users).map(([k, u]) => [k, u.id])) }));
console.log('READY');
const stop = async () => { await web.close(); await api.stop(); control.close(); await stack.stop(); process.exit(0); };
process.removeAllListeners('SIGTERM'); // vite's: it exits before the database is stopped
process.on('SIGINT', stop); process.on('SIGTERM', stop);
