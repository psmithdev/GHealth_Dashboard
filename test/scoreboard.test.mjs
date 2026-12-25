// node --test test/scoreboard.test.mjs   (made-up values throughout)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreboard, onTarget, doFirst, checkReading, checkProfile } from '../js/scoreboard/model.js';
import { vo2Target, gripTarget } from '../js/scoreboard/targets.js';
import { nextMove } from '../js/scoreboard/advice.js';

const TODAY = '2026-06-30';
const typed = (type, date, value, value2, id = `${type}-${date}-${value}`) => ({ id, date, updatedAt: 1, data: { type, value, value2 } });
const lab = (date, marker, value, unit = 'mg/dL') => ({ date, data: { results: [{ marker, value, unit, op: null, lab: 'L' }] } });
const metric = (date, name, value, source = 'google-health') => ({ date, metric: name, source, value });
const board = (d) => Object.fromEntries(scoreboard({ labs: [], metrics: [], typed: [], profile: null, ...d }, TODAY).map((i) => [i.id, i]));
const bp = (...readings) => board({ typed: readings.map(([a, b, date = '2026-06-29']) => typed('bp', date, a, b)) }).bp;

test('norms are picked by age and sex, and held at the ends of the tables', () => {
  assert.deepEqual(vo2Target({ sex: 'male', age: 40 }), { goal: 45.0, close: 37.8 });
  assert.deepEqual(vo2Target({ sex: 'female', age: 39 }), { goal: 36.1, close: 30.2 });
  assert.deepEqual(vo2Target({ sex: 'male', age: 95 }), { goal: 30.4, close: 24.4 });
  assert.deepEqual(gripTarget({ sex: 'male', age: 44 }), { goal: 51.2, close: 46.3 });
  assert.deepEqual(gripTarget({ sex: 'female', age: 101 }), { goal: 13.6, close: 11.2 });
});

test('blood pressure follows the guideline’s categories, on the average', () => {
  assert.equal(bp([119, 79]).status, 'on');
  assert.equal(bp([120, 79]).status, 'close');
  assert.equal(bp([129, 79]).status, 'close');
  assert.equal(bp([130, 70]).status, 'off');
  assert.equal(bp([115, 80]).status, 'off');
  assert.equal(bp([119.6, 70]).status, 'close'); // shown as 120
  const two = bp([140, 90], [110, 66]);
  assert.deepEqual([two.now.value, two.now.value2, two.now.count, two.status], [125, 78, 2, 'close']);
});

test('a very high newest reading is urgent for a week, whatever the average', () => {
  const x = bp([110, 70, '2026-06-20'], [181, 90, '2026-06-29']);
  assert.deepEqual([x.urgent, x.status], [true, 'off']);
  assert.equal(bp([180, 120]).urgent, false);
  assert.equal(bp([185, 90, '2026-06-01']).urgent, false);
  const items = scoreboard({ labs: [], metrics: [], typed: [typed('bp', '2026-06-29', 190, 100)], profile: null }, TODAY);
  assert.equal(doFirst(items)[0].id, 'bp');
});

test('labs use the newest draw, compare with the one before, and go out of date', () => {
  const x = board({ labs: [lab('2026-05-01', 'apob', 85), lab('2025-05-01', 'apob', 95), lab('2026-06-01', 'apob', 0.8, 'g/L')] }).apob;
  assert.deepEqual([x.now.value, x.before.value, x.change.dir, x.status], [85, 95, 'better', 'on']);
  assert.equal(board({ labs: [lab('2026-05-01', 'apob', 90)] }).apob.status, 'close');
  assert.equal(board({ labs: [lab('2024-05-01', 'apob', 60)] }).apob.status, 'old');
  assert.equal(board({ labs: [lab('2026-05-01', 'a1c', 5.7, '%')] }).a1c.status, 'off');
});

test('sleep needs a week of nights, leaves out today and never mixes devices', () => {
  const nights = (n, v) => [...Array(n)].map((_, i) => metric(`2026-06-${String(29 - i).padStart(2, '0')}`, 'sleep_asleep_min', v));
  assert.equal(board({ metrics: nights(6, 430) }).sleep.status, 'few');
  const x = board({ metrics: [...nights(7, 430), metric(TODAY, 'sleep_asleep_min', 60), metric('2026-06-05', 'sleep_asleep_min', 100, 'whoop')] }).sleep;
  assert.deepEqual([x.now.value, x.now.count, x.status], [430, 7, 'on']);
});

test('grip counts the best squeeze of the day and needs a profile for a target', () => {
  const t = [typed('grip', '2026-06-01', 50), typed('grip', '2026-06-01', 47), typed('grip', '2026-01-01', 45)];
  const x = board({ typed: t, profile: { birthYear: 1986, sex: 'male' } }).grip;
  assert.deepEqual([x.now.value, x.before.value, x.status], [50, 45, 'close']);
  assert.equal(board({ typed: t }).grip.status, 'noprofile');
});

test('nothing recorded: no crash, nothing on target, every measure has a next move', () => {
  const items = scoreboard({ labs: [], metrics: [], typed: [], profile: null }, TODAY);
  assert.equal(onTarget(items), 0);
  assert.equal(doFirst(items).length, 3);
  for (const status of ['on', 'close', 'off', 'old', 'none', 'noprofile']) {
    for (const i of items) if (!(i.id === 'a1c' && status === 'close')) assert.ok(nextMove({ ...i, status }, 'ok'), `${i.id} ${status}`);
  }
});

test('typing slips are caught', () => {
  const ok = { type: 'bp', date: TODAY, value: 120, value2: 80 };
  assert.equal(checkReading(ok, TODAY), '');
  for (const bad of [{ value: 12 }, { value2: NaN }, { value: 80, value2: 120 }, { date: '2026-07-01' }, { date: '' }]) assert.ok(checkReading({ ...ok, ...bad }, TODAY));
  assert.equal(checkProfile({ birthYear: 1986, sex: 'male' }, TODAY), '');
  for (const bad of [{ birthYear: NaN, sex: 'male' }, { birthYear: 2010, sex: 'male' }, { birthYear: 1986, sex: '' }]) assert.ok(checkProfile(bad, TODAY));
});
