// Full-stack harness for tests/e2e/auth_flow.py: the real Express API (server.js) on :3001
// against the in-memory Supabase fake (tests/api/fakeSupabase.js) on :54399. The browser
// test forwards the page's Supabase requests to the same fake, so registration (through
// the API), sign-in, session and sign-out all hit one consistent auth store. No network,
// no credentials, nothing real is touched.
//
//   node tests/e2e/auth_stack.mjs &
//   VITE_SUPABASE_URL=https://fake.supabase.co npx vite --port 5173 &
//   python3 tests/e2e/auth_flow.py
import { createFakeSupabase } from '../api/fakeSupabase.js';

const fake = await createFakeSupabase({ users: {}, jwtTokens: true, tables: { profiles: [], mock_tests: [] } });
fake.authConfig = { confirmEmail: true };
process.env.VITE_SUPABASE_URL = fake.url;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
process.env.SUPABASE_SECRET_KEY = 'service-key';
process.env.NODE_ENV = 'production';   // server.js must not auto-listen
delete process.env.REDIS_URL;
delete process.env.TURNSTILE_SECRET_KEY;

const { default: app } = await import('../../server.js');
app.listen(3001, () => {
  console.log(`FAKE_SUPABASE=${fake.url}`);
  console.log('API on http://127.0.0.1:3001');
});
