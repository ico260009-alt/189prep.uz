// Runs one named group of the remediation regression tests against the checkout under test.
// The test files and harness come from this plan's checks/harness (identical bytes on both
// revisions), so only the application code (server.js, lib/, migrations) differs.
// PPV_REACHED is printed only after the TAP output shows the selected tests actually ran
// (not skipped, no load error); the exit status then reflects the safety assertions.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [file, pattern] = process.argv.slice(2);
const checkout = process.env.PPV_CHECKOUT;
const harness = path.join(process.env.PPV_PLAN_DIR, 'checks', 'harness');
const copy = (rel) => {
  const dst = path.join(checkout, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(harness, rel), dst);
};
for (const rel of ['tests/db/pg.js', 'tests/db/supabase_stub.sql', 'tests/db/remediation.test.js',
  'tests/api/fakeSupabase.js', 'tests/api/remediation.test.js', 'tests/api/config.test.js']) copy(rel);
const nm = path.join(checkout, 'node_modules');
if (!fs.existsSync(nm)) fs.symlinkSync('/home/user/189prep.uz/node_modules', nm);

const args = ['--test', '--test-concurrency=1', '--test-reporter=tap'];
if (pattern) args.push('--test-name-pattern=' + pattern);
args.push(file);
const r = spawnSync(process.execPath, args, { cwd: checkout, encoding: 'utf8', env: { ...process.env, PG_TEST_EXCLUDE_MIGRATIONS: '', TMPDIR: '/tmp' }, timeout: 900_000 });
const out = (r.stdout || '') + (r.stderr || '');
const num = (k) => Number((out.match(new RegExp('^# ' + k + ' (\\d+)', 'm')) || [])[1] ?? NaN);
const tests = num('tests'); const pass = num('pass'); const fail = num('fail'); const skipped = num('skipped');
const loadError = /ERR_MODULE_NOT_FOUND|SyntaxError|hookFailed|Cannot find module/.test(out);
process.stdout.write(out.split('\n').filter((l) => /^\s*(not ok|ok) |^# (tests|pass|fail|skipped)/.test(l)).join('\n') + '\n');
if (!(tests > 0) || skipped > 0 || loadError) {
  console.log(`HARNESS_NOT_REACHED tests=${tests} skipped=${skipped} loadError=${loadError}`);
  process.exit(3);
}
console.log('PPV_REACHED');
console.log(`selected=${tests} pass=${pass} fail=${fail}`);
process.exit(fail === 0 && pass === tests ? 0 : 1);
