// Daily resting heart rate, HRV, sleep and weight to set beside lab results,
// from whichever sources exist: private storage, the loaded Fitbit range, a
// Whoop export, and (without private storage) the month before each draw.
import { state } from '../app/state.js';
import { fetchers } from '../app/fetchers.js';
import { isoDate, addDays, parseIso, store } from '../app/util.js';
import { TOK_KEY } from '../app/constants.js';
import { labs } from './store.js';

export const BEFORE_DAYS = 30; // days before a draw to average, not counting the draw day
const KEYS = ['rhr', 'hrv', 'sleep', 'weight'];
const FITBIT = 'google-health';
export const sourceName = (s) => (s === FITBIT ? 'Fitbit' : s === 'whoop' ? 'Whoop' : s);

const fetched = new Map(); // draw date → { rhr: [...], ... }
const toRows = (key, v) => (key === 'sleep' ? (v.days || []).map((d) => ({ date: d.date, value: d.asleep })) : v);

// Fitbit days from Google for the month before each draw. Calls onUpdate as they arrive.
export function loadBefore(onUpdate) {
  if (labs.mode !== 'local' || !store.get(TOK_KEY) || !state.data) return;
  for (const { date } of labs.draws) {
    const from = isoDate(addDays(parseIso(date), -BEFORE_DAYS));
    if (fetched.has(date) || from >= state.data.startIso) continue;
    const got = {};
    fetched.set(date, got);
    const f = fetchers(isoDate(addDays(parseIso(date), -1)), from, date, BEFORE_DAYS);
    for (const k of KEYS) {
      if (f[k].cached !== undefined) { got[k] = toRows(k, f[k].cached); continue; }
      f[k].load().then((v) => { got[k] = toRows(k, v); if (got[k].length) onUpdate(); }, () => { /* no history there: the chart just has a gap */ });
    }
  }
}

// [{ date, value, source }] oldest first
export function dailySeries(key) {
  if (labs.daily) return [...labs.daily[key]].sort((a, b) => (a.date < b.date ? -1 : 1));
  const rows = new Map();
  const add = (list, source) => { for (const r of list || []) if (r.value != null) rows.set(source + r.date, { date: r.date, value: r.value, source }); };
  for (const got of fetched.values()) add(got[key], FITBIT);
  const e = state.data && state.data[key];
  if (e && e.ok) add(toRows(key, e.v), FITBIT);
  add(labs.whoop.map((d) => ({ date: d.date, value: d[key] })), 'whoop');
  return [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Average over the days before a draw, from the source with the most days there.
export function averageBefore(series, date) {
  const from = isoDate(addDays(parseIso(date), -BEFORE_DAYS));
  const by = new Map();
  for (const r of series) if (r.date >= from && r.date < date) by.set(r.source, [...(by.get(r.source) || []), r.value]);
  const best = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  return best ? { value: best[1].reduce((a, b) => a + b, 0) / best[1].length, days: best[1].length, source: best[0] } : null;
}
