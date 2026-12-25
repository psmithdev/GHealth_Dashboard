import { civilToIso } from './util.js';

// Turning Google Health API responses into plain series. Nothing here may touch
// the page or local storage: the daily sync (worker/) runs this file too.

// The data union: the one key on a DataPoint besides name/dataSource.
const META_KEYS = new Set(['name', 'dataSource']);
export const unionOf = (p) => {
  for (const k of Object.keys(p)) if (!META_KEYS.has(k)) return p[k];
  return null;
};

const isNumLike = (v) => (typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v))));

// Preferred value fields per metric, then any numeric field as fallback —
// defensive against schema fields we haven't seen.
function pickValue(obj, preferred = []) {
  for (const k of preferred) if (obj && isNumLike(obj[k])) return Number(obj[k]);
  for (const [k, v] of Object.entries(obj || {})) {
    if (k === 'date' || k.endsWith('Metadata') || typeof v === 'object') continue;
    if (isNumLike(v)) return Number(v);
  }
  return null;
}

// ActiveZoneMinutesRollupValue has no total: earned minutes are split across
// three zone sums (int64 strings). Taking "the first numeric field" counted
// only one zone, e.g. 20 of 45 earned minutes.
const AZM_FIELDS = ['sumInFatBurnHeartZone', 'sumInCardioHeartZone', 'sumInPeakHeartZone'];
function azmTotal(v) {
  if (!AZM_FIELDS.some((f) => isNumLike(v[f]))) return pickValue(v, ['activeZoneMinutesSum']); // unknown shape
  return AZM_FIELDS.reduce((a, f) => a + (isNumLike(v[f]) ? Number(v[f]) : 0), 0);
}

export function rollupToSeries(points) {
  const out = [];
  for (const p of points) {
    const date = civilToIso(p.civilStartTime);
    if (!date) continue;
    let value = null;
    for (const [k, v] of Object.entries(p)) {
      if (['civilStartTime', 'civilEndTime', 'dataSourceFamily'].includes(k)) continue;
      if (v && typeof v === 'object') {
        value = k === 'activeZoneMinutes'
          ? azmTotal(v)
          : pickValue(v, ['countSum', 'kcalSum', 'minutesSum', 'activeZoneMinutesSum', 'millimetersSum', 'bpmAvg']);
        break;
      }
    }
    out.push({ date, value });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// strict: only the named fields count — never "any numeric field", which for
// HRV could silently swap in deep-sleep RMSSD or entropy.
export function dailyTypeToSeries(points, preferred, { strict = false } = {}) {
  const out = [];
  for (const p of points) {
    const u = unionOf(p);
    if (!u) continue;
    const date = civilToIso(u.date);
    if (!date) continue;
    const hit = preferred.find((k) => isNumLike(u[k]));
    const value = hit ? Number(u[hit]) : (strict ? null : pickValue(u, preferred));
    if (value != null) out.push({ date, value });
  }
  const byDate = new Map(out.map((r) => [r.date, r]));
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
