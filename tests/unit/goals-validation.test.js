// Study goal: the rules shared by the browser and the API (shared/learning.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EXAM_SYSTEMS, addDays, daysBetween, goalSubjects, isoWeekday, scoreProblem, tashkentDay, validateGoal } from '../../shared/learning.js';

const today = '2026-12-26';
const check = (input, current = {}) => validateGoal(input, { today, current });

describe('target score', () => {
  const cases = {
    dtm: { ok: [1, 189, 150.5, '171,5', '56.7'], range: [0.9, 189.1, 0, -5, 1000], step: [150.55] },
    milliy_sertifikat: { ok: [1, 46, 75, '65.5'], range: [0, 75.1, 189], step: [50.25] },
    sat: { ok: [400, 1350, 1600], range: [390, 1610], step: [1355] },
    ielts: { ok: [1, 6.5, 9, '7,0'], range: [0.5, 9.5], step: [6.3, 6.25] },
    alevel: { ok: [1, 80, 100], range: [0, 101], step: [80.5] },
    ap: { ok: [1, 5], range: [0, 6], step: [3.5] },
  };
  for (const [system, c] of Object.entries(cases)) {
    test(`limits of ${system}`, () => {
      for (const v of c.ok) assert.equal(scoreProblem(system, v), null, String(v));
      for (const v of c.range) assert.equal(scoreProblem(system, v), 'score_range', String(v));
      for (const v of c.step) assert.equal(scoreProblem(system, v), 'score_step', String(v));
      for (const v of ['', 'abc', null, NaN, {}]) assert.equal(scoreProblem(system, v), 'score_invalid', String(v));
    });
  }
  test('every exam system is covered and its suggestions are valid', () => {
    assert.deepEqual(Object.keys(cases).sort(), Object.keys(EXAM_SYSTEMS).sort());
    for (const [system, s] of Object.entries(EXAM_SYSTEMS)) for (const n of s.suggestions) assert.equal(scoreProblem(system, n), null, `${system} ${n}`);
  });
  test('is stored as text with a decimal point, and may be left empty', () => {
    assert.equal(check({ targetScore: '171,5' }, { examSystem: 'dtm' }).value.targetScore, '171.5');
    for (const empty of [null, '']) assert.deepEqual(check({ targetScore: empty }, { examSystem: 'dtm' }), { errors: {}, value: { targetScore: null } });
  });
  test('is checked against the exam sent with it, not the saved one', () => {
    assert.equal(check({ examSystem: 'ielts', targetScore: 7 }, { examSystem: 'dtm' }).value.targetScore, '7');
    assert.equal(check({ examSystem: 'ielts', targetScore: 150 }, { examSystem: 'dtm' }).errors.targetScore, 'score_range');
  });
  test('an old target that does not fit a new exam is cleared', () => {
    assert.equal(check({ examSystem: 'ielts' }, { examSystem: 'dtm', targetScore: 150 }).value.targetScore, null);
    assert.ok(!('targetScore' in check({ examSystem: 'dtm' }, { examSystem: 'dtm', targetScore: 150 }).value));
  });
  test('another exam needs its own subjects, and starts without the old target', () => {
    const r = check({ examSystem: 'dtm' }, { examSystem: 'ielts', subjects: ['ingliz_tili'], targetScore: 7, currentLevel: 6 });
    assert.deepEqual([r.errors, r.value.targetScore, r.value.currentLevel], [{ subjects: 'required' }, null, null]);
    assert.deepEqual(check({ examSystem: 'dtm' }, { examSystem: 'dtm', subjects: ['matematika', 'fizika'] }).errors, {});
  });
  test('values of another type are refused, not thrown on', () => {
    assert.equal(check({ examDateKind: 'approximate', examPeriod: ['2027-05'] }, {}).errors.examDate, 'required');
  });
  test('current level', () => {
    assert.equal(check({ currentLevel: '0' }, { examSystem: 'dtm' }).value.currentLevel, 0);
    assert.equal(check({ currentLevel: '' }, { examSystem: 'dtm' }).value.currentLevel, null);
    for (const v of [190, -1, 'x']) assert.equal(check({ currentLevel: v }, { examSystem: 'dtm' }).errors.currentLevel, 'score_range');
  });
});

describe('exam and subjects', () => {
  test('DTM needs exactly two different main subjects, in the order given', () => {
    assert.deepEqual(check({ examSystem: 'dtm', subjects: ['matematika', 'fizika'] }).value.subjects, ['matematika', 'fizika']);
    assert.deepEqual(check({ examSystem: 'dtm', subjects: ['fizika', 'matematika'] }).value.subjects, ['fizika', 'matematika']);
    for (const subjects of [['matematika'], ['matematika', 'matematika'], ['a', 'b', 'c']]) assert.equal(check({ examSystem: 'dtm', subjects }).errors.subjects, 'pair');
  });
  test('other exams need at least one', () => {
    assert.deepEqual(check({ examSystem: 'milliy_sertifikat', subjects: ['fizika'] }).errors, {});
    assert.equal(check({ examSystem: 'milliy_sertifikat', subjects: [] }).errors.subjects, 'required');
    for (const subjects of [[''], [5], ['x'.repeat(61)], Array.from({ length: 9 }, (_, i) => `s${i}`)]) assert.equal(check({ examSystem: 'sat', subjects }).errors.subjects, 'invalid');
  });
  test('unknown exam and status are refused', () => {
    for (const examSystem of ['', null, 'gre']) assert.equal(check({ examSystem }).errors.examSystem, 'required', String(examSystem));
    assert.equal(check({ status: 'pending' }).errors.status, 'invalid');
  });
  test('completing needs an exam and subjects, now or saved before', () => {
    assert.deepEqual(Object.keys(check({ status: 'completed' }).errors).sort(), ['examSystem', 'subjects']);
    assert.deepEqual(check({ status: 'completed' }, { examSystem: 'dtm', subjects: ['a', 'b'] }).errors, {});
    assert.deepEqual(check({ status: 'skipped' }).errors, {});
  });
  test('compulsory DTM subjects are always part of the goal, once', () => {
    assert.deepEqual(goalSubjects({ examSystem: 'dtm', subjects: ['matematika', 'fizika'] }), ['matematika', 'fizika', 'ona_tili', 'tarix']);
    assert.deepEqual(goalSubjects({ examSystem: 'ielts', subjects: ['ingliz_tili'] }), ['ingliz_tili']);
    assert.deepEqual(goalSubjects(null), []);
  });
});

describe('exam date', () => {
  const date = (examDate) => check({ examDateKind: 'exact', examDate });
  const month = (examPeriod) => check({ examDateKind: 'approximate', examPeriod });
  test('exact: today or later, at most about three years ahead, a real day', () => {
    assert.deepEqual(date(today).value, { examDateKind: 'exact', examDate: today, examPeriod: null });
    assert.equal(date('2026-12-25').errors.examDate, 'past');
    assert.deepEqual(date(addDays(today, 1100)).errors, {});
    assert.equal(date(addDays(today, 1101)).errors.examDate, 'too_far');
    for (const bad of ['', undefined, '2027-02-30', '2027-13-01', '1.05.2027', 20270501]) assert.equal(date(bad).errors.examDate, 'required', String(bad));
  });
  test('approximate: counted from the first day of the month, or from today in this month', () => {
    assert.deepEqual(month('2027-05').value, { examDateKind: 'approximate', examPeriod: '2027-05', examDate: '2027-05-01' });
    assert.equal(month('2026-12').value.examDate, today);
    assert.equal(month('2026-11').errors.examDate, 'past');
    assert.equal(month('2030-01').errors.examDate, 'too_far');
    for (const bad of ['', '2027', '2027-13', '2027-5']) assert.equal(month(bad).errors.examDate, 'required', bad);
  });
  test('unknown clears both', () => {
    assert.deepEqual(check({ examDateKind: 'unknown', examDate: '2027-01-01' }).value, { examDateKind: 'unknown', examDate: null, examPeriod: null });
    assert.equal(check({ examDateKind: 'soon' }).errors.examDate, 'required');
  });
});

describe('time', () => {
  test('study days: Monday 1 to Sunday 7, sorted, without repeats, at least one', () => {
    assert.deepEqual(check({ studyDays: [6, 1, '3', 1] }).value.studyDays, [1, 3, 6]);
    for (const bad of [[], [0], [8], [1.5], ['x'], null, 'all']) assert.equal(check({ studyDays: bad }).errors.studyDays, 'required', JSON.stringify(bad));
  });
  test('minutes a day', () => {
    for (const n of [10, 15, 90, '45', 300]) assert.equal(check({ minutesPerDay: n }).value.minutesPerDay, Number(n));
    for (const bad of [9, 301, 30.5, null, 'x']) assert.equal(check({ minutesPerDay: bad }).errors.minutesPerDay, 'required', String(bad));
  });
  test('only the fields that were sent are changed', () => {
    assert.deepEqual(check({ minutesPerDay: 30 }).value, { minutesPerDay: 30 });
    assert.deepEqual(check({}), { errors: {}, value: {} });
    assert.deepEqual(check(null), { errors: {}, value: {} });
  });
  test('days are counted in Tashkent', () => {
    assert.equal(tashkentDay(new Date('2026-12-25T18:59:59Z')), '2026-12-25');
    assert.equal(tashkentDay(new Date('2026-12-25T19:00:00Z')), '2026-12-26');
    assert.equal(daysBetween('2026-12-26', '2027-01-01'), 6);
    assert.deepEqual([isoWeekday('2026-12-26'), isoWeekday('2026-12-27'), isoWeekday('2026-12-28')], [6, 7, 1]);
  });
});
