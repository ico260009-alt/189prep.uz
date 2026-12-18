// Runs test files that exist in the checkout itself (its own version), e.g. the
// pre-existing suites, to show they pass on a revision.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const checkout = process.env.PPV_CHECKOUT;
const nm = path.join(checkout, 'node_modules');
if (!fs.existsSync(nm)) fs.symlinkSync('/home/user/189prep.uz/node_modules', nm);
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...process.argv.slice(2)], { cwd: checkout, encoding: 'utf8', timeout: 1_500_000, env: { ...process.env, TMPDIR: '/tmp' } });
const out = (r.stdout || '') + (r.stderr || '');
process.stdout.write(out.split('\n').filter((l) => /^(not ok|# (tests|pass|fail|skipped))/.test(l) || /^\s+not ok/.test(l)).join('\n') + '\n');
const n = (k) => Number((out.match(new RegExp('^# ' + k + ' (\\d+)', 'm')) || [])[1] ?? NaN);
process.exit(n('tests') > 0 && n('fail') === 0 && n('skipped') === 0 && r.status === 0 ? 0 : 1);
