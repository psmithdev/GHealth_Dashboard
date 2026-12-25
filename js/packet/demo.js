// Made-up records for ?demo=1. Nobody's real data, and nothing is saved.
import { isoDate, addDays, parseIso } from '../app/util.js';

const ROWS = [
  ['ldl', 'LDL cholesterol', 'mg/dL', null, 100, [131, 124, 112]],
  ['vitd', 'Vitamin D, 25-hydroxy', 'ng/mL', 30, 100, [19, 24, 27]],
  ['hdl', 'HDL cholesterol', 'mg/dL', 40, null, [38, 44, 52]],
  ['a1c', 'HbA1c', '%', 4, 5.7, [5.5, 5.4, 5.3]],
  ['tsh', 'TSH', 'uIU/mL', 0.4, 4.5, [1.8, 2.1, 1.7]],
];

export function demoStorage() {
  return {
    async load(today) {
      const ago = (n) => isoDate(addDays(parseIso(today), -n));
      const labs = [700, 330, 40].map((n, i) => ({ date: ago(n), data: {
        results: ROWS.map(([marker, name, unit, low, high, v]) => ({
          marker, name, unit, low, high, op: null, value: v[i],
          flag: high != null && v[i] > high ? 'high' : low != null && v[i] < low ? 'low' : null,
        })),
      } }));
      const metrics = [];
      for (let n = 1; n <= 90; n++) {
        const wave = Math.sin(n / 5);
        for (const [metric, value] of [
          ['sleep_asleep_min', 425 - n / 4 + wave * 20], ['sleep_awake_min', 48 + wave * 6], ['resting_hr_bpm', 60 + n / 40],
          ['hrv_ms', 44 - n / 30], ['steps', 9200 + wave * 1500], ['weight_kg', 80 + n / 60],
        ]) metrics.push({ date: ago(n), metric, source: 'google-health', value });
      }
      const items = { habits: [{ id: 'gym', name: 'Gym' }], supplements: [{ id: 'a', name: 'Supplement A' }, { id: 'b', name: 'Supplement B' }] };
      const checkins = [2, 3, 5, 6, 8].map((n) => ({ date: ago(n), data: { habits: { gym: n % 2 === 0 }, energy: 3 } }));
      return { labs, metrics, items, checkins, notes: null };
    },
    async save() { return 'Demo: nothing is saved'; },
  };
}
