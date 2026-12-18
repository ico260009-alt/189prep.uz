// The DTM blocks as the landing-page calculator shows them, in the order a student thinks
// of them. Points are in tenths so sums stay exact. Must match the grader
// (lib/scoring.js dtmPointsForIndex); tests/unit/landing-content.test.js checks that.
export const DTM_BLOCKS = [
  { key: 'main', tenths: 31, max: 30, firstIndex: 30 },    // questions 31-60
  { key: 'second', tenths: 21, max: 30, firstIndex: 60 },  // questions 61-90
  { key: 'core', tenths: 11, max: 30, firstIndex: 0 },     // questions 1-30 (3 subjects x 10)
];

export const formatTenths = (tenths) => `${Math.floor(tenths / 10)},${tenths % 10}`;
