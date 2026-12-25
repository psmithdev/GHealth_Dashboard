// ?demo=push, easy or recover: made-up numbers, nothing read or saved.
import { buildPlan, shiftDay } from './model.js';

const LAST_NIGHT = {
  push: { hrv: 52, rhr: 57, sleep: 452 },
  easy: { hrv: 45, rhr: 58, sleep: 431 },
  recover: { hrv: 36, rhr: 64, sleep: 338 },
};

export function demoApi(kind, date) {
  const last = LAST_NIGHT[kind] || LAST_NIGHT.push;
  const metrics = [], nights = [];
  let feel = null;
  for (let n = 60; n >= 0; n--) {
    const d = shiftDay(date, -n), wave = Math.sin(n * 1.7);
    const row = n ? { hrv: 50 + 6 * wave, rhr: 57 + 1.5 * Math.cos(n * 2.3), sleep: 440 + 25 * wave } : last;
    const put = (metric, value) => metrics.push({ date: d, metric, value });
    put('hrv_ms', row.hrv);
    put('resting_hr_bpm', row.rhr);
    put('sleep_asleep_min', row.sleep);
    put('sleep_awake_min', 35);
    if (n) put('active_zone_min', n % 2 ? 12 : 34);
    if (n < 15) nights.push({ date: d, bedMin: 23 * 60 + Math.round(12 * wave), wakeMin: 7 * 60 + Math.round(8 * wave) });
  }
  const workouts = [3, 5].map((n) => ({ date: shiftDay(date, -n), name: 'Strength Training', durSec: 3000 }));
  return {
    async load() {
      return { plan: buildPlan({ date, metrics, nights, workouts, feel }), sync: { state: 'ok', lastSyncAt: Date.now() }, push: null };
    },
    async saveFeel(f) { feel = f; },
  };
}
