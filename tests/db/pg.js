// Spins up a throwaway local PostgreSQL cluster, applies the Supabase stub and every
// migration in supabase/migrations/ in order, and exposes a tiny psql-based query
// helper. Used only by the database regression tests; skipped when no PostgreSQL
// server binaries are installed.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function findPgBin() {
  if (process.env.PG_BIN && fs.existsSync(path.join(process.env.PG_BIN, 'initdb'))) return process.env.PG_BIN;
  const base = '/usr/lib/postgresql';
  if (fs.existsSync(base)) {
    const versions = fs.readdirSync(base).sort((a, b) => Number(b) - Number(a));
    for (const v of versions) {
      const bin = path.join(base, v, 'bin');
      if (fs.existsSync(path.join(bin, 'initdb'))) return bin;
    }
  }
  const which = spawnSync('which', ['initdb'], { encoding: 'utf8' });
  if (which.status === 0) return path.dirname(which.stdout.trim());
  return null;
}

export const PG_BIN = findPgBin();

// initdb/postgres refuse to run as root, so the cluster runs as an unprivileged OS user.
function runAs() {
  if (process.getuid && process.getuid() === 0) {
    const nobody = spawnSync('id', ['-u', 'nobody'], { encoding: 'utf8' });
    if (nobody.status === 0) return 'nobody';
  }
  return null;
}

function exec(cmd, args, opts = {}) {
  const user = runAs();
  if (user) return execFileSync('runuser', ['-u', user, '--', cmd, ...args], { encoding: 'utf8', ...opts });
  return execFileSync(cmd, args, { encoding: 'utf8', ...opts });
}

export function startPostgres() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pgtest-'));
  fs.chmodSync(dir, 0o777);
  const data = path.join(dir, 'data');
  const port = String(20000 + Math.floor(Math.random() * 20000));
  exec(path.join(PG_BIN, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'pipe' });
  exec(path.join(PG_BIN, 'pg_ctl'), ['-D', data, '-o', `-p ${port} -k ${dir} -c listen_addresses=''`, '-w', '-l', path.join(dir, 'log'), 'start'], { stdio: 'pipe' });

  const psql = (sql, { role, uid } = {}) => {
    let prefix = '';
    if (uid) prefix += `SET request.jwt.claim.sub = '${uid}';\n`;
    if (role) prefix += `SET ROLE ${role};\n`;
    const out = execFileSync(path.join(PG_BIN, 'psql'), [
      '-h', dir, '-p', port, '-U', 'postgres', '-d', 'postgres',
      '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-t', '-A', '-F', '|',
    ], { input: prefix + sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    return out.split('\n').filter((l) => l !== '');
  };

  // Returns { ok, out, err } instead of throwing - for asserting on expected failures.
  const tryPsql = (sql, opts) => {
    try { return { ok: true, out: psql(sql, opts) }; }
    catch (e) { return { ok: false, err: String(e.stderr || e.message) }; }
  };

  // Same as psql, on its own connection, without blocking: for concurrency tests.
  // Resolves to { ok, out, err }.
  const psqlAsync = (sql, { role, uid } = {}) => new Promise((resolve) => {
    let prefix = '';
    if (uid) prefix += `SET request.jwt.claim.sub = '${uid}';\n`;
    if (role) prefix += `SET ROLE ${role};\n`;
    const p = spawn(path.join(PG_BIN, 'psql'), [
      '-h', dir, '-p', port, '-U', 'postgres', '-d', 'postgres',
      '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-t', '-A', '-F', '|',
    ]);
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ ok: code === 0, out: out.split('\n').filter((l) => l !== ''), err }));
    p.stdin.end(prefix + sql);
  });

  const stop = () => {
    try { exec(path.join(PG_BIN, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop'], { stdio: 'pipe' }); } catch { /* already stopped */ }
    fs.rmSync(dir, { recursive: true, force: true });
  };

  return { psql, tryPsql, psqlAsync, stop, socketDir: dir, port };
}

// `include` selects migration files by name (default: all), so a test can apply the
// migrations up to some point, seed legacy data, then apply the rest with
// applyMigrationFiles().
export function applyMigrations(db, include = () => true) {
  db.psql(fs.readFileSync(path.join(ROOT, 'tests/db/supabase_stub.sql'), 'utf8'));
  applyMigrationFiles(db, include);
}

// PG_TEST_EXCLUDE_MIGRATIONS=008_exam_integrity_remediation.sql (comma-separated) runs a
// suite against the schema without those migrations: used to show that a security
// regression test fails before its fix (docs/security-remediation/05-REGRESSION-TEST-RESULTS.md).
const EXCLUDED = new Set((process.env.PG_TEST_EXCLUDE_MIGRATIONS || '').split(',').map((x) => x.trim()).filter(Boolean));

export function applyMigrationFiles(db, include = () => true) {
  const dir = path.join(ROOT, 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql') && include(x) && !EXCLUDED.has(x)).sort()) {
    db.psql(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
}
