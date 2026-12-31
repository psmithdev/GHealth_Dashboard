// node --test test/scan.test.mjs   (made-up values throughout)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scans, scaleCompare, boneBand, checkScan } from '../js/scoreboard/scan.js';
import { scoreboard } from '../js/scoreboard/model.js';

const TODAY = '2026-06-30';
const scan = (date, fat_pct, more) => ({ id: date, date, updatedAt: 1, data: { type: 'dexa', fat_pct, ...more } });
const fat = (date, value, source = 'google-health') => ({ date, metric: 'body_fat_pct', source, value });

test('scans come oldest first, each with the one before it', () => {
  const list = scans([scan('2026-05-01', 24), scan('2025-05-01', 26), scan('2026-07-01', 20), { id: 'x', date: '2026-01-01', data: { type: 'fat', value: 22 } }], TODAY);
  assert.deepEqual(list.map((s) => [s.date, s.before && s.before.date]), [['2025-05-01', null], ['2026-05-01', '2025-05-01']]);
});

test('a scan is compared only with scale readings within two weeks of it', () => {
  const s = scan('2026-05-15', 24);
  const got = scaleCompare(s, [fat('2026-05-01', 20), fat('2026-05-29', 22), fat('2026-04-30', 40), fat('2026-05-30', 40), fat('2026-05-15', 40, 'other')]);
  assert.deepEqual(got, { value: 21, count: 2, diff: 3 });
  assert.equal(scaleCompare(s, [fat('2026-01-01', 20)]), null);
});

test('a scan never changes the seven measures', () => {
  const board = (typed) => scoreboard({ labs: [], metrics: [fat('2026-06-20', 20)], typed, profile: null }, TODAY);
  assert.deepEqual(board([scan('2026-06-25', 30)]).map((i) => i.now), board([]).map((i) => i.now));
});

test('bone bands and typing slips', () => {
  assert.deepEqual([-1, -1.1, -2.4, -2.5].map(boneBand), ['normal', 'low (osteopenia range)', 'low (osteopenia range)', 'osteoporosis range']);
  const ok = { date: TODAY, fat_pct: 24, t_score: -0.5 };
  assert.equal(checkScan(ok, TODAY), '');
  for (const bad of [{ date: '' }, { date: '2026-07-01' }, { fat_pct: undefined }, { fat_pct: 240 }, { bmd: 11 }]) assert.ok(checkScan({ ...ok, ...bad }, TODAY));
});
