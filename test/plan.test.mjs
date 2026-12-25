// node --test test/plan.test.mjs   (made-up values throughout)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, planMessage, shiftDay } from '../js/plan/model.js';

const DATE = '2026-03-11'; // a Wednesday
// 60 ordinary days, then last night
function input({ last = {}, history = 60, days = {}, ...rest } = {}) {
  const metrics = [], nights = [];
  const put = (date, row) => { for (const [metric, value] of Object.entries(row)) if (value != null) metrics.push({ date, metric, value }); };
  for (let n = history; n >= 1; n--) {
    const s = n % 2 ? 1 : -1, date = shiftDay(DATE, -n);
    put(date, { hrv_ms: 50 + 5 * s, resting_hr_bpm: 57 + s, sleep_asleep_min: 450, sleep_awake_min: 30, active_zone_min: 15, ...days[n] });
    if (n <= 14) nights.push({ date, bedMin: (23 * 60 + 40 + 40 * s) % 1440, wakeMin: 420 });
  }
  put(DATE, { hrv_ms: 51, resting_hr_bpm: 57, sleep_asleep_min: 450, sleep_awake_min: 30, ...last });
  return { date: DATE, metrics, nights, ...rest };
}
const level = (o) => buildPlan(input(o)).level;

test('a normal night means push', () => {
  const p = buildPlan(input());
  assert.equal(p.level, 'push');
  assert.equal(p.workout.title, 'Full-body strength');
  assert.deepEqual(p.week, { zoneMin: 105, zoneGoal: 150, strengthDays: 0 });
});

test('one signal off means easy; two, or one far off, means recover', () => {
  assert.equal(level({ last: { hrv_ms: 43 } }), 'easy');
  assert.equal(level({ last: { resting_hr_bpm: 61 } }), 'easy');
  assert.equal(level({ last: { sleep_asleep_min: 340 } }), 'easy');
  assert.equal(level({ last: { hrv_ms: 43, resting_hr_bpm: 61 } }), 'recover');
  assert.equal(level({ last: { hrv_ms: 35 } }), 'recover');
  assert.equal(level({ last: { resting_hr_bpm: 65 } }), 'recover');
  assert.equal(level({ last: { sleep_asleep_min: 280 } }), 'recover');
});

test('better than normal never counts against you', () => {
  assert.equal(level({ last: { hrv_ms: 80, resting_hr_bpm: 48, sleep_asleep_min: 560 } }), 'push');
});

test('a week of slightly low HRV counts even if last night was fine', () => {
  const days = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, { hrv_ms: 44 }]));
  assert.equal(level({ days, last: { hrv_ms: 49 } }), 'easy');
});

test('never says push without knowing recovery', () => {
  assert.equal(level({ last: { hrv_ms: null } }), 'easy');
  const p = buildPlan(input({ history: 10 }));
  assert.equal(p.level, 'easy');
  assert.match(p.signals[1].note, /10 of 14 nights/);
});

test('no sleep reading, no call', () => {
  assert.equal(buildPlan(input({ last: { sleep_asleep_min: null } })).ready, false);
  assert.equal(buildPlan({ date: DATE, metrics: [] }).ready, false);
});

test('how you feel can only lower the call', () => {
  assert.equal(level({ feel: 'good', last: { hrv_ms: 35 } }), 'recover');
  assert.equal(level({ feel: 'tired' }), 'easy');
  assert.equal(level({ feel: 'tired', last: { hrv_ms: null } }), 'easy');
  assert.equal(level({ feel: 'tired', last: { hrv_ms: 43 } }), 'recover');
  const sick = buildPlan(input({ feel: 'sick', last: { sleep_asleep_min: null } }));
  assert.equal(sick.level, 'recover');
  assert.equal(sick.workout.title, 'Rest');
});

test('training history picks the workout', () => {
  const gym = (...n) => n.map((x) => shiftDay(DATE, -x));
  assert.equal(buildPlan(input({ gymDays: gym(1) })).workout.title, 'Cardio intervals');
  const idle = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [n, { active_zone_min: 0 }]));
  assert.equal(buildPlan(input({ gymDays: gym(1), days: idle })).workout.title, 'Brisk cardio');
  assert.equal(level({ gymDays: gym(1, 2, 3) }), 'easy');
  const lifts = [{ date: shiftDay(DATE, -2), name: 'Strength Training', durSec: 3000 }, { date: shiftDay(DATE, -3), name: 'Walk', durSec: 3000 }];
  assert.equal(buildPlan(input({ workouts: lifts, gymDays: gym(2) })).week.strengthDays, 1);
});

test('bedtime handles nights either side of midnight and stays near the usual', () => {
  const push = buildPlan(input()).bedtime; // usual 11:40 PM, awake at 7:00
  assert.equal(push.text, '11:00 PM');
  assert.equal(push.wake, '7:00 AM');
  const easy = buildPlan(input({ last: { hrv_ms: 43 } })).bedtime;
  assert.equal(easy.text, '10:45 PM'); // 10:30 would be ideal, but no more than an hour's jump
  const nights = [1, 2, 3, 4, 5].map((n) => ({ date: shiftDay(DATE, -n), bedMin: 60, wakeMin: 420 }));
  assert.equal(buildPlan({ ...input(), nights }).bedtime.text, '12:00 AM');
  assert.equal(buildPlan({ ...input(), nights: nights.slice(1) }).bedtime, null);
});

test('the lock screen shows no readings', () => {
  const m = planMessage(buildPlan(input({ last: { hrv_ms: 43, resting_hr_bpm: 61 } })));
  assert.equal(m.title, 'Recover today');
  assert.match(m.body, /^Low HRV and raised resting heart rate\. Easy walk and stretching, 20–30 min\. Bed by /);
  assert.doesNotMatch(m.body, /43|61/);
});

test('a resting heart rate far up for three days adds a warning', () => {
  const p = buildPlan(input({ days: { 1: { resting_hr_bpm: 70 }, 2: { resting_hr_bpm: 70 } }, last: { resting_hr_bpm: 70 } }));
  assert.match(p.warning, /contact a doctor/);
  assert.equal(buildPlan(input({ last: { resting_hr_bpm: 70 } })).warning, null);
});
