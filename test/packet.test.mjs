// node --test test/packet.test.mjs   (made-up values throughout)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byTest, sortTests, drawDates, valueText, rangeText, draftQuestions, trends, habitCounts, supplementNames } from '../js/packet/model.js';

const r = (name, value, flag, extra) => ({ marker: name, name, unit: 'u', op: null, value, low: 1, high: 5, flag, ...extra });
const draw = (date, ...results) => ({ date, data: { results } });

test('tests are sorted by their latest result, whatever order draws arrive in', () => {
  const s = sortTests(byTest([
    draw('2026-02-01', r('a', 9, 'high'), r('b', 3, null), r('c', 2, null), r('d', 7, null, { low: null, high: null })),
    draw('2025-01-01', r('a', 2, null), r('b', 0.5, 'low')),
  ]));
  assert.deepEqual([s.now, s.earlier, s.within, s.noRange].map((g) => g.map((t) => t.name)), [['a'], ['b'], ['c'], ['d']]);
  assert.deepEqual(s.now[0].readings.map((x) => x.value), [2, 9]);
  assert.match(draftQuestions(s.now), /^a: my last result was above the lab’s range \(9 u, Feb 2026\)/);
});

test('the same test in another unit is kept apart', () => {
  assert.equal(byTest([draw('2026-01-01', r('a', 1, null)), draw('2026-02-01', r('a', 1, null, { unit: 'v' }))]).length, 2);
});

test('only the newest six draws are shown', () => {
  const tests = byTest([1, 2, 3, 4, 5, 6, 7].map((m) => draw(`2025-0${m}-01`, r('a', m, null))));
  assert.deepEqual(drawDates(tests).map((d) => d.slice(5, 7)), ['02', '03', '04', '05', '06', '07']);
});

test('limits and one-sided ranges read as printed', () => {
  assert.equal(valueText({ op: '<', value: 4 }), '<4');
  assert.equal(rangeText({ low: null, high: 100 }), 'up to 100');
  assert.equal(rangeText({ low: 40, high: null }), '40 or more');
  assert.equal(rangeText({ low: null, high: null }), 'not given');
});

test('averages leave out today, skip gaps and never mix devices', () => {
  const row = (date, value, source = 'google-health') => ({ date, metric: 'steps', source, value });
  const [t] = trends([row('2026-06-30', 1), row('2026-06-29', 1000), row('2026-06-10', 3000),
    row('2026-05-01', 500), row('2026-06-20', 9999, 'whoop'), row('2026-01-01', 7)], '2026-06-30');
  assert.equal(t.source, 'google-health');
  assert.deepEqual([t.now, t.before], [{ value: 2000, days: 2 }, { value: 500, days: 1 }]);
  assert.deepEqual(trends([], '2026-06-30'), []);
});

test('habits count only logged days; removed items are left out', () => {
  const items = { habits: [{ id: 'g', name: 'Gym' }, { id: 'x', name: 'Old', removed: true }], supplements: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', removed: true }] };
  const recs = [{ data: { habits: { g: true } } }, { data: { habits: {}, energy: 3 } }, { data: { habits: {}, supplements: {}, energy: null, note: '' } }];
  assert.deepEqual(habitCounts(recs, items), [{ name: 'Gym', done: 1, logged: 2 }]);
  assert.deepEqual(habitCounts([], items), []);
  assert.deepEqual(supplementNames(items), ['A']);
  assert.deepEqual(supplementNames(null), []);
});
