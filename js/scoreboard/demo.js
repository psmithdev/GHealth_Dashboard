// Made-up records for ?demo=1. Nobody's real data; changes last until a reload.
import { isoDate, addDays, parseIso } from '../app/util.js';

export function demoStorage() {
  let typed = null, profile = { birthYear: new Date().getFullYear() - 45, sex: 'male' }, seq = 0;
  return {
    async load(today) {
      const ago = (n) => isoDate(addDays(parseIso(today), -n));
      const labs = [[700, 98, 124, 5.6], [330, 91, 112, 5.4], [40, 82, 97, 5.3]].map(([n, apob, ldl, a1c]) => ({ date: ago(n), data: { results: [
        { marker: 'apob', unit: 'mg/dL', op: null, value: apob, lab: 'Sample Lab' }, { marker: 'ldl', unit: 'mg/dL', op: null, value: ldl, lab: 'Sample Lab' },
        { marker: 'a1c', unit: '%', op: null, value: a1c, lab: 'Sample Lab' }, { marker: 'glucose', unit: 'mg/dL', op: null, value: 94, lab: 'Sample Lab' },
      ] } }));
      const metrics = [];
      for (let n = 1; n <= 400; n++) {
        const wave = Math.sin(n / 9);
        metrics.push({ date: ago(n), metric: 'sleep_asleep_min', source: 'google-health', value: Math.round(402 - n / 20 + wave * 25) });
        if (n % 6 === 0) metrics.push({ date: ago(n), metric: 'vo2max', source: 'google-health', value: +(41.5 - n / 90 + wave * 0.4).toFixed(1) });
        if (n % 4 === 0) metrics.push({ date: ago(n), metric: 'body_fat_pct', source: 'google-health', value: +(20.5 + n / 110 + wave * 0.4).toFixed(1) });
      }
      typed ||= [[96, 133, 84], [61, 131, 83], [33, 128, 79], [12, 126, 78], [5, 125, 77], [2, 127, 79]].map(([n, value, value2]) => ({ type: 'bp', n, value, value2 }))
        .map(({ n, ...data }) => ({ id: `demo-${seq++}`, date: ago(n), updatedAt: 0, data }));
      return { labs, metrics, typed: [...typed], profile, sync: 'ok' };
    },
    async addReading({ date, ...data }) { typed.push({ id: `demo-${seq++}`, date, updatedAt: Date.now(), data }); },
    async deleteReading(id) { typed = typed.filter((r) => r.id !== id); },
    async saveProfile(p) { profile = p; },
  };
}
