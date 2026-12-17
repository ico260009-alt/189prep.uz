// Database regression tests for migration 005: online status without public user IDs.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const U = {
  student: '11111111-1111-4111-8111-111111111111',
  other: '22222222-2222-4222-8222-222222222222',
  admin: '33333333-3333-4333-8333-333333333333',
  suspended: '44444444-4444-4444-8444-444444444444',
};
let db;
const as = (uid, sql) => db.tryPsql(sql, { role: 'authenticated', uid });

describe('user_presence and touch_presence() (migration 005)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    db.psql(`
      INSERT INTO auth.users (id, email) VALUES ${Object.entries(U).map(([k, id]) => `('${id}', '${k}@example.com')`).join(',')};
      UPDATE public.profiles SET role = 'admin' WHERE id = '${U.admin}';
      UPDATE public.profiles SET is_suspended = true WHERE id = '${U.suspended}';`);
  });
  after(() => db && db.stop());

  test('a signed-in user can record that they are online', () => {
    const r = as(U.student, 'SELECT public.touch_presence();');
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.user_presence WHERE user_id = '${U.student}';`), ['1']);
  });

  test('anonymous visitors cannot call touch_presence() or read presence', () => {
    assert.equal(db.tryPsql('SELECT public.touch_presence();', { role: 'anon' }).ok, false);
    const read = db.tryPsql('SELECT count(*) FROM public.user_presence;', { role: 'anon' });
    assert.notDeepEqual(read.out, ['1'], 'anon could read presence rows');
  });

  test('students cannot see who is online (not even themselves)', () => {
    as(U.other, 'SELECT public.touch_presence();');
    assert.deepEqual(as(U.student, 'SELECT count(*) FROM public.user_presence;').out, ['0']);
  });

  test('students cannot write presence rows directly or fake another user', () => {
    const ins = as(U.student, `INSERT INTO public.user_presence (user_id) VALUES ('${U.admin}');`);
    assert.equal(ins.ok, false);
    const upd = as(U.student, `UPDATE public.user_presence SET last_seen_at = now() + interval '1 day';`);
    assert.equal(upd.ok, false);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.user_presence WHERE user_id = '${U.admin}';`), ['0']);
  });

  test('admins see every online user', () => {
    const r = as(U.admin, `SELECT count(*) FROM public.user_presence WHERE last_seen_at > now() - interval '2 minutes';`);
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(r.out, ['2']);
  });

  test('repeated heartbeats within 30 s do not rewrite the row', () => {
    db.psql(`UPDATE public.user_presence SET last_seen_at = now() - interval '10 seconds' WHERE user_id = '${U.student}';`);
    const before = db.psql(`SELECT last_seen_at FROM public.user_presence WHERE user_id = '${U.student}';`);
    as(U.student, 'SELECT public.touch_presence();');
    assert.deepEqual(db.psql(`SELECT last_seen_at FROM public.user_presence WHERE user_id = '${U.student}';`), before);
    db.psql(`UPDATE public.user_presence SET last_seen_at = now() - interval '5 minutes' WHERE user_id = '${U.student}';`);
    as(U.student, 'SELECT public.touch_presence();');
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.user_presence WHERE user_id = '${U.student}' AND last_seen_at > now() - interval '5 seconds';`), ['1']);
  });

  test('suspended accounts are not recorded as online', () => {
    assert.equal(as(U.suspended, 'SELECT public.touch_presence();').ok, true);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.user_presence WHERE user_id = '${U.suspended}';`), ['0']);
  });

  test('deleting a user removes their presence row', () => {
    db.psql(`DELETE FROM auth.users WHERE id = '${U.other}';`);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.user_presence WHERE user_id = '${U.other}';`), ['0']);
  });
});
