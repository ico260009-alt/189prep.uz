// Every query of the admin views names columns and relations that exist in the migrated
// schema. PostgREST answers 400 to a query that does not, which had emptied the Reports,
// Audit log and Notifications pages (audit P0-4): an embedded table needs a foreign key
// between the two public tables, and user_id columns reference auth.users.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPostgres, applyMigrations } from './pg.js';

let db; let columns; let links;
before(() => {
  db = startPostgres();
  applyMigrations(db);
  columns = new Set(db.psql("SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema = 'public';"));
  links = new Set(db.psql(`SELECT a.relname || '>' || b.relname FROM pg_constraint c JOIN pg_class a ON a.oid = c.conrelid JOIN pg_class b ON b.oid = c.confrelid
    WHERE c.contype = 'f' AND a.relnamespace = 'public'::regnamespace AND b.relnamespace = 'public'::regnamespace;`));
});
after(() => db?.stop());

function problems(table, select) {
  const found = [];
  let depth = 0; let item = '';
  const items = [];
  for (const ch of `${select},`) {
    if (ch === ',' && depth === 0) { items.push(item.trim()); item = ''; continue; }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    item += ch;
  }
  for (const it of items.filter(Boolean)) {
    const embed = /^(?:\w+:)?(\w+)(?:!\w+)*\((.*)\)$/.exec(it);
    if (embed) {
      if (!links.has(`${table}>${embed[1]}`) && !links.has(`${embed[1]}>${table}`)) found.push(`${table} has no relation to ${embed[1]}`);
      found.push(...problems(embed[1], embed[2]));
    } else if (it !== '*') {
      const name = it.replace(/^\w+:/, '');
      if (!columns.has(`${table}.${name}`)) found.push(`${table}.${name} does not exist`);
    }
  }
  return found;
}

test('admin views only read columns and relations that exist', () => {
  const dir = new URL('../../src/pages/Admin/views/', import.meta.url);
  let checked = 0;
  const bad = [];
  for (const file of fs.readdirSync(dir)) {
    const src = fs.readFileSync(new URL(file, dir), 'utf8');
    for (const m of src.matchAll(/\.from\('(\w+)'\)\s*\.select\('([^']+)'/g)) {
      checked += 1;
      bad.push(...problems(m[1], m[2]).map((p) => `${file}: ${p}`));
    }
  }
  assert.ok(checked >= 10, `only ${checked} queries found`);
  assert.deepEqual(bad, []);
});
