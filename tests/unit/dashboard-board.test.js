// The dashboard board's figures: days to the exam (the outline numeral), the lead line and the
// score scale. They are read from the goal and the completed exams only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysLeft, examLeadText, goalProgress } from '../../src/components/learning/goals/goalForm.js';

const today = '2026-12-26';
const dtm = { examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: 160, examDate: '2027-03-11', examDateKind: 'exact' };
const exam = (score, maxScore = 189, examSystem = 'dtm') => ({ score, maxScore, examSystem });

test('days to the exam: only a fixed date still ahead', () => {
  assert.equal(daysLeft(dtm, today), 75);
  assert.equal(daysLeft({ ...dtm, examDate: '2026-12-01' }, today), null);
  assert.equal(daysLeft({ ...dtm, examDateKind: 'approximate', examPeriod: '2027-03' }, today), null);
  assert.equal(daysLeft({ ...dtm, examDate: null }, today), null);
  assert.equal(daysLeft(null, today), null);
});

test('lead line names the exam and the time left, and is silent once the date has passed', () => {
  assert.equal(examLeadText(dtm, 'uz', today), 'DTM imtihonigacha 75 kun');
  assert.equal(examLeadText(dtm, 'ru', today), 'До экзамена ДТМ: 75 дней');
  assert.equal(examLeadText({ ...dtm, examDateKind: 'approximate', examPeriod: '2027-03', examDate: '2027-03-15' }, 'uz', today), 'DTM imtihonigacha taxminan 79 kun');
  assert.equal(examLeadText({ ...dtm, examDate: '2026-12-01' }, 'uz', today), null);
  assert.equal(examLeadText({ ...dtm, examDate: null }, 'uz', today), null);
  assert.equal(examLeadText({ examSystem: null }, 'uz', today), null);
});

test('score scale: last, best and the distance to the target on the goal scale', () => {
  const p = goalProgress(dtm, exam(100.9), [exam(100.9), exam(109.3)], 'uz');
  assert.equal(p.max, 189);
  assert.deepEqual(p.last, { score: 100.9, estimate: false });
  assert.equal(p.best.score, 109.3);
  assert.equal(p.gap, 59.1);
  assert.equal(p.gapText, 'Oxirgi natijadan maqsadgacha 59,1 ball.');
  assert.equal(goalProgress(dtm, exam(170), [exam(170)], 'ru').gapText, 'Последний результат достиг цели.');
  // A result of another exam, or of a block not out of 189, is not put on the DTM scale.
  assert.equal(goalProgress(dtm, exam(60, 75, 'milliy_sertifikat'), [], 'uz').last, null);
  assert.equal(goalProgress(dtm, exam(30, 60), [], 'uz').last, null);
});
