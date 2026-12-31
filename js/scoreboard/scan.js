// DEXA body scans: records of kind `measurement` with type `dexa`. Pure
// functions (no DOM, no network), so they also run under node for tests.
// data: { v, type, fat_pct, fat_kg?, lean_kg?, bone_kg?, bmd?, t_score?, vat_g?,
//   fat_pct_age_pctile?, device?, regions?: [{ name, fat_kg, lean_kg, fat_pct }] }
// Everything is as the report printed it; lean leaves out bone.
import { isoDate, addDays, parseIso } from '../app/util.js';

const NEAR_DAYS = 14; // scale readings this close to a scan are compared with it

export const FIELDS = [
  { id: 'fat_pct', name: 'Body fat', unit: '%', dec: 1, limits: [3, 70] },
  { id: 'fat_kg', name: 'Fat', mass: true, dec: 1, limits: [1, 200] },
  { id: 'lean_kg', name: 'Lean mass (no bone)', mass: true, dec: 1, limits: [15, 150] },
  { id: 'vat_g', name: 'Visceral (belly organ) fat', unit: 'g', dec: 0, limits: [0, 8000] },
  { id: 'bmd', name: 'Bone density', unit: 'g/cm²', dec: 3, limits: [0.4, 2] },
  { id: 't_score', name: 'Bone density T-score', unit: '', dec: 1, limits: [-7, 7] },
];

// Oldest first; each scan carries the one before it
export function scans(typed, today) {
  const list = typed.filter((r) => r.data && r.data.type === 'dexa' && r.date <= today && Number.isFinite(r.data.fat_pct))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.updatedAt - b.updatedAt));
  return list.map((r, i) => ({ id: r.id, date: r.date, data: r.data, before: i ? list[i - 1] : null }));
}

// The scale's average body fat around the scan, from the source with the most
// readings there. diff > 0: the scan read higher than the scale.
export function scaleCompare(scan, metrics) {
  const from = isoDate(addDays(parseIso(scan.date), -NEAR_DAYS)), to = isoDate(addDays(parseIso(scan.date), NEAR_DAYS));
  const by = new Map();
  for (const r of metrics) {
    if (r.metric !== 'body_fat_pct' || r.date < from || r.date > to || !Number.isFinite(r.value)) continue;
    by.set(r.source, [...(by.get(r.source) || []), r.value]);
  }
  const best = [...by.values()].sort((a, b) => b.length - a.length)[0];
  if (!best) return null;
  const value = best.reduce((a, b) => a + b, 0) / best.length;
  return { value, count: best.length, diff: scan.data.fat_pct - value };
}

// The World Health Organization's bands, which scan reports print too
export const boneBand = (t) => (t >= -1 ? 'normal' : t > -2.5 ? 'low (osteopenia range)' : 'osteoporosis range');

// Limits only catch slips such as a missing digit
export function checkScan({ date, ...data }, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return 'Pick a date.';
  if (date > today) return 'The date can’t be in the future.';
  if (data.fat_pct == null) return 'Body fat is needed. The rest can stay blank.';
  const bad = FIELDS.find((f) => data[f.id] != null && !(data[f.id] >= f.limits[0] && data[f.id] <= f.limits[1]));
  return bad ? `${bad.name} doesn’t look right. Check it and try again.` : '';
}
