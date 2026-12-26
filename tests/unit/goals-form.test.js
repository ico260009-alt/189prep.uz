// The goal form, the dashboard's next step and the first visit rule (components/learning/goals).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { STEP_FIELDS, changedFields, checkForm, chooseExam, chooseFirst, examChoices, firstMains, goalDateText, goalErrorText, goalToForm, monthChoices, resultOnGoalScale, resumeStep, secondMains, stepPayload, timeLeftText } from '../../src/components/learning/goals/goalForm.js';
import { nextStep } from '../../src/components/learning/goals/nextStep.js';
import { shouldSetUpGoal } from '../../src/components/learning/goals/firstVisit.js';
import { practiceBody, weakKey } from '../../src/components/learning/goals/weakPractice.js';

const today = '2026-12-26';
const DTM = { system: 'dtm', subjects: ['fizika', 'matematika', 'tarix'], pairs: [['matematika', 'fizika'], ['matematika', 'ingliz_tili'], ['fizika', 'matematika']], mocks: 5 };
const MILLIY = { system: 'milliy_sertifikat', subjects: ['fizika', 'matematika'], pairs: [], mocks: 2 };
const NEW = { status: 'pending', examSystem: null, subjects: [], targetScore: null, examDate: null, examDateKind: 'unknown', examPeriod: null, currentLevel: null, minutesPerDay: null, studyDays: [] };
const SAVED = { ...NEW, status: 'completed', examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: 171.5, examDate: '2027-05-10', examDateKind: 'exact', minutesPerDay: 120, studyDays: [1, 3] };

describe('goal form', () => {
  test('the second main subject depends on the first', () => {
    assert.deepEqual(firstMains(DTM), ['fizika', 'matematika']);
    assert.deepEqual(secondMains(DTM, 'matematika'), ['fizika', 'ingliz_tili']);
    assert.deepEqual(chooseFirst(DTM, 'fizika', 'ingliz_tili'), ['fizika', 'matematika']); // the only one left
    assert.deepEqual(chooseFirst(DTM, 'matematika', 'ingliz_tili'), ['matematika', 'ingliz_tili']);
    assert.deepEqual(chooseFirst(DTM, 'matematika'), ['matematika']);
    assert.deepEqual(secondMains({ ...DTM, pairs: [] }, 'tarix'), ['fizika', 'matematika']);
  });
  test('a saved exam or pair without papers stays on the list', () => {
    const exams = examChoices({ exams: [DTM] }, { examSystem: 'dtm', subjects: ['tarix', 'fizika'] });
    assert.deepEqual(secondMains(exams[0], 'tarix'), ['fizika']);
    assert.equal(DTM.pairs.length, 3); // the options themselves are not changed
    assert.deepEqual(examChoices({ exams: [MILLIY] }, SAVED).map((e) => e.system), ['milliy_sertifikat', 'dtm']);
    assert.deepEqual(examChoices({ exams: [{ ...MILLIY, subjects: [null] }] }, NEW), []);
  });
  test('first set-up suggests time, an edit shows what was saved', () => {
    assert.deepEqual([goalToForm(NEW, { today }).minutesPerDay, goalToForm(NEW, { today }).studyDays.length], [30, 6]);
    assert.deepEqual([goalToForm(NEW, { today, edit: true }).minutesPerDay, goalToForm(NEW, { today, edit: true }).studyDays], [null, []]);
    const f = goalToForm(SAVED, { today, edit: true });
    assert.deepEqual([f.targetScore, f.examDateKind, f.examDate, f.minutesPerDay], ['171,5', 'exact', '2027-05-10', 120]);
    assert.deepEqual(checkForm({ ...stepPayload(0, f, SAVED), ...stepPayload(1, f), ...stepPayload(2, f), status: 'completed' }, f, today), {});
  });
  test('a date that has passed is not offered again', () => {
    const f = goalToForm({ ...SAVED, examDate: '2026-12-25' }, { today });
    assert.deepEqual([f.examDateKind, f.examDate, f.passedDate], ['unknown', '', '2026-12-25']);
    const month = goalToForm({ ...SAVED, examDateKind: 'approximate', examPeriod: '2026-12', examDate: '2026-12-20' }, { today });
    assert.deepEqual([month.examDateKind, month.examPeriod, month.passedDate], ['approximate', '2026-12', null]);
  });
  test('another exam clears the scores of the old scale and says so to the server', () => {
    const f = goalToForm({ ...SAVED, currentLevel: 120 }, { today });
    const other = chooseExam(f, MILLIY, SAVED);
    assert.deepEqual([other.subjects, other.targetScore, other.currentLevel], [[], '', '']);
    assert.deepEqual(stepPayload(0, { ...other, subjects: ['fizika'] }, SAVED), { examSystem: 'milliy_sertifikat', subjects: ['fizika'], targetScore: null, currentLevel: null });
    assert.deepEqual([chooseExam(other, DTM, SAVED).targetScore, chooseExam(other, DTM, SAVED).subjects], ['171,5', ['matematika', 'fizika']]);
    // A target from the old profile page is a DTM score.
    const legacy = { ...NEW, targetScore: 189 };
    assert.equal(chooseExam(goalToForm(legacy, { today }), DTM, legacy).targetScore, '189');
    assert.equal(chooseExam(goalToForm(legacy, { today }), MILLIY, legacy).targetScore, '');
  });
  test('a missing exam is asked for before its subjects', () => {
    const f = goalToForm(NEW, { today });
    assert.deepEqual(checkForm(stepPayload(0, f, NEW), f, today), { examSystem: 'required' });
  });
  test('messages go away for the field that changed', () => {
    const f = goalToForm(NEW, { today });
    assert.deepEqual(changedFields(f, { ...f, examDateKind: 'exact' }), ['examDate']);
    assert.deepEqual(changedFields(f, { ...f, examSystem: 'dtm', targetScore: '5' }), ['examSystem', 'targetScore']);
  });
  test('continues from the first unanswered step', () => {
    assert.deepEqual([NEW, { ...NEW, examSystem: 'dtm', subjects: ['a', 'b'] }, SAVED].map(resumeStep), [0, 1, 2]);
  });
  test('every error has its own words in both languages', () => {
    const codes = { examSystem: ['required'], subjects: ['required', 'pair'], targetScore: ['score_invalid', 'score_range', 'score_step'], currentLevel: ['score_range'], examDate: ['required', 'past', 'too_far'], minutesPerDay: ['required'], studyDays: ['required'] };
    assert.deepEqual(Object.keys(codes), STEP_FIELDS.flat());
    for (const [field, list] of Object.entries(codes)) for (const code of list) for (const system of ['dtm', 'sat', 'ielts', 'ap']) {
      const uz = goalErrorText(field, code, system, 'uz'); const ru = goalErrorText(field, code, system, 'ru');
      assert.notEqual(uz, goalErrorText('x', 'x', system, 'uz'), `${field}.${code}`); assert.match(ru, /[а-я]/); assert.doesNotMatch(uz + ru, /undefined|NaN/);
    }
  });
  test('months: this one first, across the year', () => {
    assert.deepEqual(monthChoices(today).slice(0, 3), ['2026-12', '2027-01', '2027-02']);
    assert.equal(monthChoices(today, '2029-06').at(-1), '2029-06'); assert.equal(monthChoices(today).length, 24);
  });
});

describe('goal in words', () => {
  const left = (examDate, kind = 'exact', period = null, lang = 'uz') => timeLeftText({ examDate, examDateKind: kind, examPeriod: period }, lang, today);
  test('time left', () => {
    assert.deepEqual([left(null), left('2026-12-25'), left(today), left('2026-12-27'), left('2027-01-05')], [null, 'Imtihon sanasi o‘tgan', 'Bugun', 'Ertaga', '10 kun']);
    assert.deepEqual([left('2027-01-16', 'exact', null, 'ru'), left('2027-01-17', 'exact', null, 'ru'), left('2027-01-06', 'exact', null, 'ru')], ['21 день', '22 дня', '11 дней']);
    // Only the month is known: it is not over before its last day.
    assert.equal(left('2026-12-20', 'approximate', '2026-12'), 'Shu oyda');
    assert.equal(left('2027-05-01', 'approximate', '2027-05'), 'Taxminan 126 kun');
    assert.equal(left('2026-11-01', 'approximate', '2026-11'), 'Imtihon sanasi o‘tgan');
  });
  test('date', () => {
    assert.equal(goalDateText(SAVED, 'uz'), '10-may 2027'); assert.equal(goalDateText(SAVED, 'ru'), '10 мая 2027');
    assert.equal(goalDateText({ examDateKind: 'approximate', examPeriod: '2027-05', examDate: '2027-05-01' }, 'ru'), 'май 2027, примерно');
    assert.equal(goalDateText(NEW, 'uz'), null);
  });
  test('results are compared only where the scales allow it', () => {
    const exam = (examSystem, score, maxScore) => ({ examSystem, score, maxScore });
    assert.deepEqual(resultOnGoalScale(exam('dtm', 109.4, 189), SAVED), { score: 109.4, estimate: false });
    assert.equal(resultOnGoalScale(exam('dtm', 20, 33), SAVED), null);
    assert.equal(resultOnGoalScale(exam('milliy_sertifikat', 20, 30), SAVED), null);
    assert.deepEqual(resultOnGoalScale(exam('milliy_sertifikat', 20, 30), { examSystem: 'milliy_sertifikat' }), { score: 50, estimate: true });
    assert.equal(resultOnGoalScale(exam('sat', 20, 40), { examSystem: 'sat' }), null);
    assert.equal(resultOnGoalScale(null, SAVED), null);
  });
});

describe('next step', () => {
  const topic = { examSystem: 'dtm', subject: 'matematika', topic: 'geometriya', label: 'Geometriya', total: 14, correct: 2 };
  const run = (action, opts = {}) => nextStep(action, { lang: 'uz', examSystem: 'dtm', ...opts }).run;
  test('starts what it names', () => {
    assert.deepEqual(run({ kind: 'continue_exam', testId: 't1' }), { type: 'exam', testId: 't1' });
    assert.deepEqual(run({ kind: 'continue_practice', sessionId: 's1', practiceKind: 'topic' }), { type: 'open', to: '/practice/session/s1' });
    assert.deepEqual(run({ kind: 'review', count: 5 }), { type: 'start', kind: 'review', body: {} });
    assert.deepEqual(run({ kind: 'weak_topic', topic }), { type: 'start', kind: 'practice', body: { examSystem: 'dtm', subject: 'matematika', topics: ['geometriya'], count: 10, source: 'dashboard' } });
    assert.deepEqual(run({ kind: 'mock', testId: 't2', premium: false }), { type: 'exam', testId: 't2' });
    assert.deepEqual(run({ kind: 'mock', testId: 't2', premium: true }, { premium: true }), { type: 'exam', testId: 't2' });
    assert.deepEqual(run({ kind: 'mock', testId: 't2', premium: true }), { type: 'open', to: '/mocks' }); // not openable without Pro
    assert.equal(run({ kind: 'done' }), null); assert.equal(run(undefined), null);
  });
  test('plan tasks carry their id, and a free set stays within the free size', () => {
    const task = (t, opts) => run({ kind: 'plan_task', task: { id: 'p1', payload: {}, ...t } }, opts);
    assert.deepEqual(task({ kind: 'daily' }), { type: 'start', kind: 'daily', body: { planTaskId: 'p1' } });
    assert.deepEqual(task({ kind: 'review', questionCount: 12 }), { type: 'start', kind: 'review', body: { count: 12, planTaskId: 'p1' } });
    assert.deepEqual(task({ kind: 'topic', subject: 'fizika', topic: 'optika', questionCount: 30 }), { type: 'start', kind: 'practice', body: { examSystem: 'dtm', subject: 'fizika', topics: ['optika'], count: 20, source: 'plan', planTaskId: 'p1' } });
    assert.equal(task({ kind: 'topic', subject: 'fizika', topic: 'optika', questionCount: 30 }, { premium: true }).body.count, 30);
    assert.deepEqual(task({ kind: 'mixed', questionCount: 10 }).body, { examSystem: 'dtm', count: 10, source: 'plan', planTaskId: 'p1' });
    assert.deepEqual(task({ kind: 'mock', payload: { testId: 't9' } }), { type: 'exam', testId: 't9' });
    assert.deepEqual(task({ kind: 'analysis' }), { type: 'open', to: '/results' });
    assert.deepEqual(task({ kind: 'analysis', payload: { sessionId: 's7' } }), { type: 'open', to: '/results/s7' });
    assert.equal(nextStep({ kind: 'plan_task', task: { id: 'p1', kind: 'analysis' } }, { lang: 'uz' }).done.id, 'p1');
    assert.equal(nextStep({ kind: 'plan_task', task: { id: 'p1', kind: 'topic', subject: 'fizika', topic: 'optika' } }, { lang: 'uz' }).done, undefined);
  });
  test('is written in both languages without gaps', () => {
    const actions = [{ kind: 'continue_exam', title: 'A' }, { kind: 'continue_practice', practiceKind: 'review', answered: 1, total: 5 }, { kind: 'review', count: 3 }, { kind: 'weak_topic', topic }, { kind: 'mock', title: 'B', minutes: 180 }, { kind: 'done' },
      ...['daily', 'review', 'topic', 'mixed', 'mock', 'analysis'].map((kind) => ({ kind: 'plan_task', task: { kind, subject: 'fizika', topic: 'optika', label: 'Optika', minutes: 20 } }))];
    for (const a of actions) for (const lang of ['uz', 'ru']) { const s = nextStep(a, { lang }); for (const text of [s.title, s.body]) { assert.ok(text, `${a.kind} ${lang}`); assert.doesNotMatch(text, /undefined|null|NaN|, ,|, $/); } }
  });
  test('weak topic buttons', () => {
    assert.deepEqual(practiceBody(null), { count: 10, source: 'diagnostic' });
    assert.notEqual(weakKey(topic), weakKey(null));
  });
});

describe('first visit', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
  const fresh = { goal: { status: 'pending' }, reviews: { total: 0 }, weak: { answered: 0 }, daily: { sessionId: null } };
  test('a new student is taken to the set-up once', () => {
    const s = store();
    assert.equal(shouldSetUpGoal(fresh, 'u1', s), true); assert.equal(shouldSetUpGoal(fresh, 'u1', s), false);
    assert.equal(shouldSetUpGoal(fresh, 'u2', s), true); // another account on the same phone
  });
  test('never after skipping or finishing, nor with any history', () => {
    for (const status of ['skipped', 'completed']) assert.equal(shouldSetUpGoal({ ...fresh, goal: { status } }, 'u', store()), false);
    for (const part of [{ lastExam: {} }, { unfinishedExam: {} }, { unfinishedPractice: {} }, { reviews: { total: 1 } }, { weak: { answered: 3 } }, { daily: { sessionId: 'x' } }]) assert.equal(shouldSetUpGoal({ ...fresh, ...part }, 'u', store()), false, JSON.stringify(part));
  });
  test('without storage nobody is redirected in a circle', () => {
    assert.equal(shouldSetUpGoal(fresh, 'u', { getItem() { throw new Error('blocked'); } }), false);
  });
});
