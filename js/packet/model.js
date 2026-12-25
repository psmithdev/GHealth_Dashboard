// Works out what goes in the doctor packet. Pure functions (no DOM, no
// network), so they also run under node for tests. Flags are only ever the
// ones the lab gave against its own printed range; nothing here judges a value.
import { isoDate, addDays, parseIso, hm } from '../app/util.js';

export const RECENT_DAYS = 30;
export const WINDOW_DAYS = 90;
const MAX_DRAWS = 6;

// ---------- labs ----------
// records from /api/records/lab -> one entry per test, readings oldest first
export function byTest(records) {
  const tests = new Map();
  const draws = [...records].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const { date, data } of draws) {
    for (const r of (data && data.results) || []) {
      const key = `${r.marker || r.name}|${r.unit}`;
      if (!tests.has(key)) tests.set(key, { key, readings: [] });
      const t = tests.get(key);
      Object.assign(t, { name: r.name, unit: r.unit, group: r.group }); // newest wording wins
      t.readings.push({ date, op: r.op, value: r.value, low: r.low, high: r.high, flag: r.flag });
    }
  }
  return [...tests.values()].map((t) => ({ ...t, last: t.readings.at(-1) }));
}

const hasRange = (r) => r.low != null || r.high != null;

export function sortTests(tests) {
  const out = { now: [], earlier: [], within: [], noRange: [] };
  for (const t of tests) {
    if (t.last.flag) out.now.push(t);
    else if (t.readings.some((r) => r.flag)) out.earlier.push(t);
    else if (hasRange(t.last)) out.within.push(t);
    else out.noRange.push(t);
  }
  return out;
}

// The newest draws that measured at least one of these tests, oldest first
export const drawDates = (tests) => [...new Set(tests.flatMap((t) => t.readings.map((r) => r.date)))].sort().slice(-MAX_DRAWS);

const num = (v) => (typeof v === 'number' ? String(+v.toFixed(Math.abs(v) >= 100 ? 1 : 2)) : String(v ?? ''));
export const valueText = (r) => `${r.op || ''}${num(r.value)}`;
export const flagLetter = (r) => ({ high: 'H', low: 'L' }[r.flag] || '');
export function rangeText(r) {
  if (r.low != null && r.high != null) return `${num(r.low)}–${num(r.high)}`;
  if (r.high != null) return `up to ${num(r.high)}`;
  return r.low != null ? `${num(r.low)} or more` : 'not given';
}
export const longDate = (iso) => parseIso(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const shortDate = (iso) => parseIso(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

// A starting point the person edits, never saved until they change something
export const draftQuestions = (now) => now.map((t) => (
  `${t.name}: my last result was ${t.last.flag === 'high' ? 'above' : 'below'} the lab’s range (${valueText(t.last)} ${t.unit}, ${shortDate(t.last.date)}). What could explain it, and should we retest?`
)).join('\n');

// ---------- daily numbers ----------
export const METRICS = [
  { id: 'sleep_asleep_min', name: 'Time asleep per night', show: hm },
  { id: 'sleep_awake_min', name: 'Awake during the night', show: hm },
  { id: 'resting_hr_bpm', name: 'Resting heart rate', show: (v) => `${Math.round(v)} bpm` },
  { id: 'hrv_ms', name: 'Heart rate variability', show: (v) => `${Math.round(v)} ms` },
  { id: 'steps', name: 'Steps per day', show: (v) => Math.round(v).toLocaleString('en-US') },
  { id: 'weight_kg', name: 'Weight', weight: true },
];
export const sourceName = (s) => ({ 'google-health': 'Fitbit', whoop: 'Whoop' }[s] || s);

export const trendRange = (today) => {
  const t = parseIso(today); // today is only partly recorded, so it is left out
  return { from: isoDate(addDays(t, -WINDOW_DAYS)), recent: isoDate(addDays(t, -RECENT_DAYS)), to: isoDate(addDays(t, -1)) };
};

const average = (rows) => (rows.length ? { value: rows.reduce((s, r) => s + r.value, 0) / rows.length, days: rows.length } : null);

// Devices measure differently, so both averages come from the one source that
// has the newest reading.
export function trends(rows, today) {
  const { from, recent, to } = trendRange(today);
  return METRICS.flatMap((m) => {
    const mine = rows.filter((r) => r.metric === m.id && r.date >= from && r.date <= to && Number.isFinite(r.value));
    if (!mine.length) return [];
    const { source } = mine.reduce((a, b) => (b.date > a.date ? b : a));
    const same = mine.filter((r) => r.source === source);
    return [{ ...m, source, now: average(same.filter((r) => r.date >= recent)), before: average(same.filter((r) => r.date < recent)) }];
  });
}

// ---------- check-ins ----------
const anyOn = (o) => Object.values(o || {}).some(Boolean);
export function habitCounts(records, items) {
  const days = records.map((r) => r.data || {})
    .filter((d) => anyOn(d.habits) || anyOn(d.supplements) || d.energy != null || d.note);
  return ((items && items.habits) || []).filter((h) => !h.removed)
    .map((h) => ({ name: h.name, done: days.filter((d) => d.habits && d.habits[h.id]).length, logged: days.length }))
    .filter((h) => h.logged);
}
export const supplementNames = (items) => ((items && items.supplements) || []).filter((s) => !s.removed).map((s) => s.name);
