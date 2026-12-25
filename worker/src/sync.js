import { dateFilters, timeFilters } from '../../js/app/filters.js';
import { rollupToSeries, dailyTypeToSeries } from '../../js/app/parse.js';
import {
  normalizeSleep, normalizeWeight, normalizeBodyFat, normalizeHrZones, normalizeExercise,
} from '../../js/app/normalize.js';
import { accessToken, client, SignInNeeded } from './google.js';
import { getState, setState, upsertMetrics, replaceRecords, SYNC_SOURCE } from './db.js';
import { open } from './vault.js';

const HOUR = 3600 * 1000;
export const RECENT_DAYS = 10; // re-read each time: trackers sync late and Google revises past days
const CHUNK_DAYS = 14; // the most one rollup request may cover
const SYNC_EVERY = 6 * HOUR;

export const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);
export const localToday = (timeZone, now = Date.now()) => new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(now);
// Physical-time filters are padded to cover the local day in any time zone;
// the normalizers then keep only samples whose local date is in range.
const pad = (iso, dir) => new Date(Date.parse(`${iso}T00:00:00Z`) + dir * 14 * HOUR).toISOString();

const one = (metric, series) => ({ metrics: series.map((r) => ({ date: r.date, metric, value: r.value })) });
const wide = (names, rows) => rows.flatMap((r) => Object.entries(names)
  .map(([field, metric]) => ({ date: r.date, metric, value: r[field] })));

const SLEEP = {
  asleep: 'sleep_asleep_min', inPeriod: 'sleep_in_period_min', deep: 'sleep_deep_min', light: 'sleep_light_min',
  rem: 'sleep_rem_min', awake: 'sleep_awake_min', napMin: 'nap_min',
};
const ZONES = {
  light: 'hr_zone_light_min', moderate: 'hr_zone_moderate_min', vigorous: 'hr_zone_vigorous_min', peak: 'hr_zone_peak_min',
};

// What gets saved. GPS routes and minute-by-minute heart rate are left out on purpose.
function jobs(g, from, to) {
  const endEx = shiftDay(to, 1);
  const rollup = (type, metric, scale = 1) => async () => one(metric, rollupToSeries(await g.rollup(type, from, endEx))
    .map((r) => ({ ...r, value: r.value == null ? null : r.value / scale })));
  const daily = (type, metric, fields, opts) => async () => one(metric,
    dailyTypeToSeries(await g.list(type, dateFilters(type, from, endEx)), fields, opts));
  const sample = (type, metric, normalize) => async () => one(metric, normalize(
    await g.list(type, timeFilters(type, 'sample_time.physical_time', pad(from, -1), pad(endEx, 1))), from, to));
  return {
    steps: rollup('steps', 'steps'),
    'active zone minutes': rollup('active-zone-minutes', 'active_zone_min'),
    'active energy': rollup('active-energy-burned', 'active_energy_kcal'),
    distance: rollup('distance', 'distance_km', 1e6), // mm → km
    floors: rollup('floors', 'floors'),
    'heart rate zones': async () => ({
      metrics: wide(ZONES, normalizeHrZones(await g.rollup('time-in-heart-rate-zone', from, endEx), from, to)),
    }),
    'resting heart rate': daily('daily-resting-heart-rate', 'resting_hr_bpm', ['beatsPerMinute']),
    'heart rate variability': daily('daily-heart-rate-variability', 'hrv_ms', ['averageHeartRateVariabilityMilliseconds'], { strict: true }),
    'oxygen saturation': daily('daily-oxygen-saturation', 'spo2_pct', ['averagePercentage']),
    'respiratory rate': daily('daily-respiratory-rate', 'resp_rate_brpm', ['breathsPerMinute', 'breathsPerMinuteAverage', 'averageBreathsPerMinute']),
    'VO2 max': daily('daily-vo2-max', 'vo2max', ['vo2Max', 'vo2MaxMillilitersPerMinuteKilogram', 'millilitersPerKilogramPerMinute']),
    weight: sample('weight', 'weight_kg', normalizeWeight),
    'body fat': sample('body-fat', 'body_fat_pct', normalizeBodyFat),
    sleep: async () => {
      const points = await g.list('sleep', [
        ...timeFilters('sleep', 'interval.civil_end_time', `${from}T00:00:00`, `${endEx}T00:00:00`),
        ...timeFilters('sleep', 'interval.civil_end_time', from, endEx),
        ...timeFilters('sleep', 'interval.end_time', pad(from, -1), pad(endEx, 1)),
      ], { pageSize: 25 });
      const { days, sessions } = normalizeSleep(points, from, to);
      return {
        metrics: wide(SLEEP, days),
        kind: 'sleep', truncated: points.truncated,
        records: sessions.map((s) => ({ id: String(s.startMs), date: s.dateIso, data: s })),
      };
    },
    workouts: async () => {
      const points = await g.list('exercise', [
        ...timeFilters('exercise', 'interval.start_time', pad(from, -1), pad(endEx, 1)),
        ...timeFilters('exercise', 'interval.civil_start_time', `${from}T00:00:00`, `${endEx}T00:00:00`),
      ], { pageSize: 25, maxPages: 10 });
      return {
        metrics: [], kind: 'workout', truncated: points.truncated,
        records: normalizeExercise(points, from, endEx)
          .map((w) => ({ id: w.id || String(w.startMs), date: w.dateIso, data: w })),
      };
    },
  };
}

// Fetch and save one stretch of days. A type that fails doesn't stop the
// others. → [{ name, message, retry }] for the ones that did.
async function syncRange(db, g, from, to) {
  const list = Object.entries(jobs(g, from, to));
  const results = [];
  const work = async () => {
    for (let job = list.shift(); job; job = list.shift()) {
      const [name, run] = job;
      try { results.push({ name, ...(await run()) }); } catch (e) {
        const retry = !e.status || e.status === 401 || e.status === 429 || e.status >= 500;
        results.push({ name, error: { name, message: e.message, retry } });
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);

  const now = Date.now();
  const ok = results.filter((r) => !r.error);
  const metrics = ok.flatMap((r) => r.metrics)
    .filter((r) => r.date >= from && r.date <= to && Number.isFinite(r.value));
  const writes = metrics.length ? [upsertMetrics(db, SYNC_SOURCE, metrics, now)] : [];
  for (const r of ok) {
    if (!r.records?.length) continue;
    const [prune, save] = replaceRecords(db, r.kind, r.records, from, to, now);
    writes.push(...(r.truncated ? [save] : [prune, save]));
  }
  if (writes.length) await db.batch(writes);
  const errors = results.filter((r) => r.error).map((r) => r.error);
  for (const r of ok) if (r.truncated) errors.push({ name: r.name, message: 'more entries than one run saves', retry: false });
  return errors;
}

async function session(env, conn) {
  const token = await accessToken(await open(env, conn.key));
  const filterChoice = await getState(env.DB, 'filters') || {};
  return { g: client(token, filterChoice), saveFilters: () => setState(env.DB, 'filters', filterChoice).run() };
}

const describe = (errors) => errors.map((e) => `${e.name}: ${e.message}`);

// After an outage longer than the days re-read each time (say, an expired
// sign-in nobody noticed), send the history job back over the gap.
async function refillGap(db, lastSyncAt, today) {
  if (!lastSyncAt || Date.now() - lastSyncAt < (RECENT_DAYS - 2) * 24 * HOUR) return;
  const bf = await getState(db, 'backfill');
  if (!bf) return;
  const from = bf.done ? shiftDay(new Date(lastSyncAt).toISOString().slice(0, 10), -RECENT_DAYS) : bf.from;
  await setState(db, 'backfill', { from, nextTo: shiftDay(today, -RECENT_DAYS), done: false }).run();
}

// Read the most recent days. Used by the schedule and by "Sync now".
export async function syncRecent(env) {
  const db = env.DB;
  const conn = await getState(db, 'connection');
  if (!conn) return { state: 'off' };
  const prev = await getState(db, 'status') || {};
  let next;
  try {
    const { g, saveFilters } = await session(env, conn);
    const today = localToday(conn.timeZone);
    const errors = await syncRange(db, g, shiftDay(today, 1 - RECENT_DAYS), today);
    await saveFilters();
    const retry = errors.some((e) => e.retry);
    next = {
      state: retry ? 'retrying' : 'ok',
      lastSyncAt: retry ? prev.lastSyncAt : Date.now(),
      problems: describe(errors),
      fails: retry ? (prev.fails || 0) + 1 : 0,
    };
    if (!retry) await refillGap(db, prev.lastSyncAt, today);
  } catch (e) {
    next = {
      state: e instanceof SignInNeeded ? 'needs_signin' : 'retrying',
      lastSyncAt: prev.lastSyncAt, problems: [e.message], fails: (prev.fails || 0) + 1,
    };
  }
  next.lastTryAt = Date.now();
  await setState(db, 'status', next).run();
  return next;
}

// Fill in older history, newest first, one chunk per run.
async function backfillStep(env) {
  const db = env.DB;
  const conn = await getState(db, 'connection');
  const bf = await getState(db, 'backfill');
  if (!conn || !bf || bf.done || (bf.waitUntil || 0) > Date.now()) return;
  const from = [shiftDay(bf.nextTo, 1 - CHUNK_DAYS), bf.from].sort().at(-1);
  let next;
  try {
    const { g, saveFilters } = await session(env, conn);
    const errors = await syncRange(db, g, from, bf.nextTo);
    await saveFilters();
    if (errors.some((e) => e.retry)) throw new Error(describe(errors).join('; '));
    next = { from: bf.from, nextTo: shiftDay(from, -1), done: from <= bf.from };
  } catch (e) {
    console.warn('history chunk failed:', e.message);
    const fails = (bf.fails || 0) + 1;
    next = { ...bf, fails, waitUntil: Date.now() + Math.min(2 ** fails * HOUR / 4, 6 * HOUR) };
  }
  await setState(db, 'backfill', next).run();
}

// Runs every 15 minutes and does at most one job, which keeps each run small
// enough for Cloudflare's free plan.
export async function tick(env, now = Date.now()) {
  const conn = await getState(env.DB, 'connection');
  if (!conn) return 'off';
  const st = await getState(env.DB, 'status') || {};
  if (st.state === 'needs_signin') return 'needs_signin';
  const wait = st.fails ? Math.min(2 ** (st.fails - 1) * HOUR / 4, SYNC_EVERY) : SYNC_EVERY;
  // a minute of slack, because the schedule itself drifts by a few seconds
  if (!st.lastTryAt || now - st.lastTryAt >= wait - 60000) { await syncRecent(env); return 'recent'; }
  if (st.fails) return 'waiting';
  await backfillStep(env);
  return 'history';
}

export async function status(env) {
  const [conn, st, bf] = await Promise.all(['connection', 'status', 'backfill'].map((k) => getState(env.DB, k)));
  if (!conn) return { state: 'off', lastSyncAt: null };
  return {
    state: st?.state || 'starting',
    lastSyncAt: st?.lastSyncAt || null,
    problems: st?.problems || [],
    connectedAt: conn.connectedAt,
    history: bf ? { from: bf.from, savedBackTo: shiftDay(bf.nextTo, 1), done: !!bf.done } : null,
  };
}
