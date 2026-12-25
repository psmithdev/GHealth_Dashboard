// Works out the scoreboard. Pure functions (no DOM, no network), so they also
// run under node for tests. Stored values are metric; the page converts them.
import { isoDate, addDays, parseIso } from '../app/util.js';
import { vo2Target, gripTarget, fatTarget } from './targets.js';

export const HISTORY_DAYS = 730;
export const METRICS = ['vo2max', 'body_fat_pct', 'sleep_asleep_min'];
const WINDOW = 30; // days averaged for things that bounce around day to day
const BEFORE = 90; // ...compared with the 90 days before those
const MIN_NIGHTS = 7;

const shift = (iso, n) => isoDate(addDays(parseIso(iso), n));
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
export const ageOf = (profile, today) => Number(today.slice(0, 4)) - profile.birthYear;

// ---------- the seven measures ----------
// better: which direction is good. averaged: show a 30-day average instead of
// the newest reading. steady: a smaller change than this is shown as steady.
// maxAge: days until a reading is too old to count.
export const MEASURES = [
  { id: 'vo2', name: 'Cardio fitness', better: 'up', metric: 'vo2max', averaged: true, steady: 0.5, maxAge: 90, target: vo2Target, personal: true },
  { id: 'bp', name: 'Blood pressure', better: 'down', averaged: true, steady: 2, maxAge: 90, target: () => ({ goal: 120, goal2: 80 }) },
  { id: 'apob', name: 'ApoB', better: 'down', lab: 'apob', steady: 3, maxAge: 400, target: () => ({ goal: 90, close: 99 }) },
  { id: 'a1c', name: 'Blood sugar (HbA1c)', better: 'down', lab: 'a1c', steady: 0.1, maxAge: 400, target: () => ({ goal: 5.7 }) },
  { id: 'grip', name: 'Grip strength', better: 'up', steady: 1, maxAge: 180, target: gripTarget, personal: true },
  { id: 'fat', name: 'Body fat', better: 'down', metric: 'body_fat_pct', averaged: true, steady: 0.5, maxAge: 90, target: fatTarget, personal: true },
  { id: 'sleep', name: 'Sleep', better: 'up', metric: 'sleep_asleep_min', averaged: true, steady: 10, maxAge: 30, minCount: MIN_NIGHTS, target: () => ({ goal: 420, close: 390 }) },
];
const LAB_UNITS = { apob: 'mg/dL', ldl: 'mg/dL', a1c: '%', glucose: 'mg/dL' };

// ---------- readings: [{ date, value, value2?, op?, source, id? }] oldest first ----------
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at || 0) - (b.at || 0));

export function labReadings(labs, marker) {
  return labs.flatMap(({ date, data }) => ((data && data.results) || [])
    .filter((r) => r.marker === marker && r.unit === LAB_UNITS[marker] && Number.isFinite(r.value))
    .map((r) => ({ date, value: r.value, op: r.op, source: r.lab || 'lab' }))).sort(byDate);
}
const typedReadings = (records, type) => records.filter((r) => r.data && r.data.type === type && Number.isFinite(r.data.value))
  .map((r) => ({ id: r.id, at: r.updatedAt, date: r.date, value: r.data.value, value2: r.data.value2, source: 'typed' })).sort(byDate);

// Devices measure differently, so only the source with the newest reading counts.
function oneSource(readings) {
  const last = readings.at(-1);
  return last ? readings.filter((r) => r.source === last.source) : [];
}

function readingsFor(m, { labs, metrics, typed }, today) {
  if (m.lab) return labReadings(labs, m.lab).filter((r) => r.date <= today);
  // today's sleep may still be syncing, so days from a tracker end yesterday
  const daily = m.metric ? metrics.filter((r) => r.metric === m.metric && r.date < today && Number.isFinite(r.value)) : [];
  return oneSource([...daily, ...typedReadings(typed, m.id).filter((r) => r.date <= today)].sort(byDate));
}

const averageOf = (list) => (list.length ? {
  value: mean(list.map((r) => r.value)), count: list.length,
  ...(list[0].value2 != null && { value2: mean(list.map((r) => r.value2)) }),
} : null);

// What to show now, and what to compare it with
function nowAndBefore(m, readings) {
  const last = readings.at(-1);
  if (!m.averaged) {
    const prev = readings.filter((r) => r.date < last.date).at(-1);
    // several squeezes on one day: the best one counts
    const best = m.better === 'up' ? readings.filter((r) => r.date === last.date).reduce((a, b) => (b.value > a.value ? b : a)) : last;
    return { now: { ...best, count: 1 }, before: prev || null };
  }
  const from = shift(last.date, 1 - WINDOW), older = shift(from, -BEFORE);
  return {
    now: averageOf(readings.filter((r) => r.date >= from)),
    before: averageOf(readings.filter((r) => r.date >= older && r.date < from)),
  };
}

// One point per month for tracker averages, otherwise one per day
export function chartPoints(m, readings) {
  const groups = new Map();
  for (const r of readings) {
    const key = m.metric ? r.date.slice(0, 7) : r.date;
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  return [...groups].map(([key, list]) => {
    const a = m.averaged || m.better === 'down' ? averageOf(list) : { value: Math.max(...list.map((r) => r.value)) };
    return { date: m.metric ? `${key}-15` : key, month: !!m.metric, value: a.value, value2: a.value2 };
  });
}

// ---------- judging ----------
// Compare what is shown, so "120" on screen is never called "under 120".
const round = (m, v) => (v == null ? v : +v.toFixed(['bp', 'sleep', 'apob'].includes(m.id) ? 0 : 1));

export function grade(m, now, target) {
  const v = round(m, now.value);
  if (m.id === 'bp') {
    const low = round(m, now.value2);
    if (v >= 130 || low >= 80) return 'off';
    return v >= 120 ? 'close' : 'on';
  }
  if (m.better === 'up') return v >= target.goal ? 'on' : target.close != null && v >= target.close ? 'close' : 'off';
  return v < target.goal ? 'on' : target.close != null && v <= target.close ? 'close' : 'off';
}

function change(m, now, before) {
  if (!before) return null;
  const d = now.value - before.value;
  // for blood pressure, whichever of the two numbers moved more
  const d2 = now.value2 != null && before.value2 != null ? now.value2 - before.value2 : 0;
  const by = Math.abs(d2) > Math.abs(d) ? d2 : d;
  if (Math.abs(by) < m.steady) return { by, dir: 'steady' };
  return { by, dir: (by > 0) === (m.better === 'up') ? 'better' : 'worse' };
}

// Higher than 180 or 120 on the newest reading of the past week
const isUrgent = (last, today) => (last.value > 180 || last.value2 > 120) && last.date >= shift(today, -7);

// data: { labs, metrics, typed, profile } -> one entry per measure.
// status: on | close | off | old | few | noprofile | none
export function scoreboard(data, today) {
  const profile = data.profile && { ...data.profile, age: ageOf(data.profile, today) };
  return MEASURES.map((m) => {
    const readings = readingsFor(m, data, today);
    const target = m.personal && !profile ? null : m.target(profile);
    const item = { ...m, readings, target, points: chartPoints(m, readings) };
    if (!readings.length) return { ...item, status: 'none' };
    const last = readings.at(-1);
    const { now, before } = nowAndBefore(m, readings);
    const urgent = m.id === 'bp' && isUrgent(last, today);
    let status = target ? grade(m, now, target) : 'noprofile';
    if (last.date < shift(today, -m.maxAge)) status = 'old';
    else if (now.count < (m.minCount || 1)) status = 'few';
    if (urgent) status = 'off';
    return { ...item, last, now, before, change: change(m, now, before), status, urgent };
  });
}

export const onTarget = (items) => items.filter((i) => i.status === 'on').length;

// The most useful things to do first: what is off target, then what is
// missing or out of date, then what is nearly there.
const RANK = { off: 1, noprofile: 2, none: 3, old: 3, close: 4 };
export const doFirst = (items, max = 3) => items
  .filter((i) => RANK[i.status])
  .sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0) || RANK[a.status] - RANK[b.status])
  .slice(0, max);

// ---------- typing in a reading ----------
// Limits only catch slips such as a missing digit. Stored in metric units.
export const LIMITS = { bp: [60, 280], bp2: [30, 180], grip: [3, 120], fat: [3, 70], vo2: [8, 95] };
export function checkReading({ type, date, value, value2 }, today) {
  const within = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return 'Pick a date.';
  if (date > today) return 'The date can’t be in the future.';
  if (!within(value, LIMITS[type]) || (type === 'bp' && !within(value2, LIMITS.bp2))) return 'That number doesn’t look right. Check it and try again.';
  if (type === 'bp' && value2 >= value) return 'The top number should be higher than the bottom one.';
  return '';
}
export const checkProfile = ({ birthYear, sex }, today) => {
  const age = Number(today.slice(0, 4)) - birthYear;
  if (!Number.isInteger(birthYear) || age > 110 || age < 0) return 'Enter the year you were born, such as 1980.';
  if (age < 20) return 'These targets are for adults aged 20 and over.';
  return ['male', 'female'].includes(sex) ? '' : 'Pick male or female. The published norms only come in those two.';
};
