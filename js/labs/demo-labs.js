// Made-up lab results and wearable history for ?demo=1. Nobody's real data.
import { isoDate, addDays } from '../app/util.js';
import { MARKERS } from './markers.js';
import { flagOf } from './parse.js';

// [marker, low, high, one value per draw (oldest first)]
const ROWS = [
  ['chol', null, 200, [212, 204, 196, 188]], ['ldl', null, 100, [131, 124, 112, 97]], ['hdl', 40, null, [47, 49, 52, 55]],
  ['tg', null, 150, [142, 118, 104, 88]], ['apob', null, 90, [null, 98, 91, 82]], ['hscrp', null, 1, [1.9, 1.2, 0.8, 0.6]],
  ['glucose', 65, 99, [101, 97, 94, 90]], ['a1c', 4, 5.7, [5.6, 5.5, 5.4, 5.3]], ['insulin', 2.6, 24.9, [null, null, 8.1, 6.4]],
  ['creat', 0.6, 1.3, [1.02, 1.05, 1.01, 1.04]], ['egfr', 60, null, [96, 93, 97, 94]], ['k', 3.5, 5.1, [4.2, 4.4, 4.1, 4.3]],
  ['alt', null, 46, [38, 31, 27, 24]], ['ast', 10, 40, [29, 27, 25, 24]],
  ['vitd', 30, 100, [19, 27, 38, 46]], ['ferritin', 38, 380, [74, 82, 95, 101]], ['hcy', null, 11.4, [null, 13.9, 12.8, 12.1]], ['b12', 232, 1240, [null, null, null, 512]],
  ['tsh', 0.4, 4.5, [1.8, 2.1, 1.7, 1.9]], ['testo', 250, 1100, [null, 488, 541, 575]],
  ['hgb', 13.2, 17.1, [14.8, 15.1, 15, 15.3]], ['wbc', 3.8, 10.8, [6.1, 5.4, 5.8, 5.2]], ['plt', 140, 400, [241, 236, 229, 233]],
];
const AGO = [1090, 700, 330, 40];

export function demoLabs() {
  const now = new Date();
  const draws = AGO.map((ago, i) => ({
    date: isoDate(addDays(now, -ago)), updatedAt: 0,
    data: {
      v: 1, labs: ['Sample Lab'],
      results: ROWS.filter((r) => r[3][i] != null).map(([id, low, high, vals]) => {
        const m = MARKERS.get(id);
        return {
          marker: id, name: m.name, group: m.group, op: null, value: vals[i], unit: m.unit, low, high,
          flag: flagOf(vals[i], { lo: low, hi: high, loIncl: true, hiIncl: low != null }), lab: 'Sample Lab',
          printed: { name: m.name, value: String(vals[i]), unit: m.unit, range: '' },
        };
      }),
    },
  })).reverse();
  const wave = (i, a, b) => a + Math.sin(i / 23) * b + Math.sin(i / 5.3) * b * 0.6;
  const whoop = [], fitbit = { rhr: [], hrv: [], sleep: [], weight: [] };
  for (let ago = 1120; ago >= 0; ago--) {
    const date = isoDate(addDays(now, -ago));
    const p = 1 - ago / 1120; // slow improvement over three years
    const v = { rhr: Math.round(wave(ago, 63 - p * 7, 1.5)), hrv: Math.round(wave(ago + 9, 38 + p * 10, 4)), sleep: Math.round(wave(ago + 4, 398 + p * 34, 22)) };
    if (ago > 620) whoop.push({ date, ...v, rr: 14.6, spo2: 96 });
    else if (ago < 560) {
      for (const k of ['rhr', 'hrv', 'sleep']) fitbit[k].push({ date, value: v[k], source: 'google-health' });
      if (ago % 4 === 0) fitbit.weight.push({ date, value: +(wave(ago, 84 - p * 5, 0.4)).toFixed(1), source: 'google-health' });
    }
  }
  for (const k of ['rhr', 'hrv', 'sleep']) fitbit[k] = [...whoop.map((d) => ({ date: d.date, value: d[k], source: 'whoop' })), ...fitbit[k]];
  return { draws, whoop, daily: fitbit };
}
