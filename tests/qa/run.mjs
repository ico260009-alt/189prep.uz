// node tests/qa/run.mjs <distDir> <outDir> [TC-001,TC-002 | all]
import fs from 'node:fs';
import path from 'node:path';
import { seed } from './seed.mjs';
import { cases, Worker } from './harness.mjs';
await import('./cases1.mjs'); await import('./cases2.mjs'); await import('./cases3.mjs');

const [dist, out, only = 'all'] = process.argv.slice(2);
if (cases.length !== 108) throw new Error(`expected 108 cases, got ${cases.length}`);
const shots = path.resolve(out, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
await seed();
const file = path.join(out, 'results.json');
const results = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).map((r) => [r.id, r]) : []);
const chosen = cases.filter((c) => only === 'all' || only.split(',').includes(c.id));
const queue = chosen.filter((c) => !c.serial);
const serial = chosen.filter((c) => c.serial);
const workers = await Promise.all([0, 1, 2, 3].map(async (n) => { const w = new Worker(n, dist, shots); await w.start(); return w; }));
const one = async (w, c) => {
  fs.rmSync(path.join(shots, `${c.id}.png`), { force: true });
  const r = await w.run(c);
  results.set(r.id, r);
  const bad = r.checks.filter((x) => !x.ok).map((x) => `${x.main ? '✗' : '~'} ${x.text}${x.detail ? ` [${x.detail}]` : ''}`);
  console.log(`${r.id} ${r.status} ${(r.ms / 1000).toFixed(1)}s ${c.name}${r.error ? `\n    ERROR ${r.error}` : ''}${r.blocked ? `\n    ${r.blocked}` : ''}${bad.length ? `\n    ${bad.join('\n    ')}` : ''}`);
};
await Promise.all(workers.map(async (w) => { while (queue.length) await one(w, queue.shift()); }));
for (const c of serial) await one(workers[0], c);
await Promise.all(workers.map((w) => w.stop()));
const list = cases.map((c) => results.get(c.id)).filter(Boolean);
fs.writeFileSync(file, JSON.stringify(list, null, 1));
const count = {}; for (const r of list) count[r.status] = (count[r.status] || 0) + 1;
console.log(JSON.stringify(count));
process.exit(0);
