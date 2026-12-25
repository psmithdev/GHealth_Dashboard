// Where lab results live. With the private storage API on this site (/api) they
// go there; without it, in this browser. The rest of the page can't tell.
// One record per blood draw: { date, updatedAt, data: { v, labs, results } }.
import { store, isoDate, addDays } from '../app/util.js';
import { state } from '../app/state.js';
import { demoLabs } from './demo-labs.js';

const LABS_KEY = 'ghd_labs_v1';
const WHOOP_KEY = 'ghd_whoop_v1';
const API = '/api';

export const labs = {
  mode: null, // 'cloud' | 'local' | 'demo' once loaded
  err: null,
  draws: [], // newest first
  whoop: [], // [{ date, rhr, hrv, sleep, rr, spo2 }]
  daily: null, // cloud only: { metric: [{ date, value, source }] }
  unsent: 0, // cloud only: draws still saved only in this browser
};

const byDateDesc = (a, b) => (a.date < b.date ? 1 : -1);
const localDraws = () => store.get(LABS_KEY) || [];
const saveLocal = (key, v) => {
  try { store.set(key, v); } catch { throw new Error('This browser’s storage is full, so nothing was saved.'); }
};

async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      redirect: 'manual', cache: 'no-store', ...opts,
      headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch { throw new Error('Couldn’t reach your private storage. Check your connection and reload.'); }
  if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) throw new Error('Your sign-in to this site has expired. Reload the page.');
  const json = (r.headers.get('content-type') || '').includes('json');
  if (!json && (r.ok || r.status === 404 || r.status === 405)) return { missing: true }; // a static host with no /api
  if (r.status === 404 || r.status === 409) return { status: r.status };
  if (!r.ok) throw new Error(`Your private storage answered with an error (${r.status}).`);
  return json ? r.json() : {};
}

// daily metrics this page uses: name here → name in storage
const METRICS = { rhr: 'resting_hr_bpm', hrv: 'hrv_ms', sleep: 'sleep_asleep_min', weight: 'weight_kg' };
const WHOOP_METRICS = { rhr: 'resting_hr_bpm', hrv: 'hrv_ms', sleep: 'sleep_asleep_min', rr: 'resp_rate_brpm', spo2: 'spo2_pct' };

async function loadDaily() {
  const now = new Date();
  const j = await api(`/metrics?from=${isoDate(addDays(now, -3650))}&to=${isoDate(now)}&metric=${Object.values(METRICS).join(',')}`);
  const out = {};
  for (const [k, m] of Object.entries(METRICS)) out[k] = (j.rows || []).filter((r) => r.metric === m).map((r) => ({ date: r.date, value: r.value, source: r.source }));
  labs.daily = out;
}

let loading = null;
export function loadLabs(force) {
  if (loading && !force) return loading;
  loading = (async () => {
    labs.err = null;
    if (state.demo) {
      if (labs.mode !== 'demo') Object.assign(labs, { mode: 'demo' }, demoLabs());
      return;
    }
    const local = localDraws();
    labs.whoop = store.get(WHOOP_KEY) || [];
    try {
      const j = await api('/records/lab');
      if (j.missing || !j.records) {
        labs.mode = 'local';
        labs.draws = local.sort(byDateDesc);
        return;
      }
      labs.mode = 'cloud';
      const remote = j.records.map((r) => ({ date: r.date || r.id, updatedAt: r.updatedAt, data: r.data }));
      const have = new Set(remote.map((d) => d.date));
      const only = local.filter((d) => !have.has(d.date));
      labs.unsent = local.length;
      labs.draws = [...remote, ...only].sort(byDateDesc);
      await loadDaily();
    } catch (e) {
      // not "local": saving there while storage is merely unreachable would split the history
      labs.mode = labs.mode || 'offline';
      labs.err = e.message;
      if (!labs.draws.length) labs.draws = local.sort(byDateDesc);
    }
  })();
  return loading;
}

async function putDraw(d) {
  const r = await api(`/records/lab/${d.date}`, { method: 'PUT', body: JSON.stringify({ date: d.date, updatedAt: d.updatedAt, data: d.data }) });
  if (r.status === 409) throw new Error('These results were changed in another tab or device. Reload, then try again.');
  if (r.missing || r.status) throw new Error('Your private storage didn’t accept the results.');
}
const assertOnline = () => { if (labs.mode === 'offline' || !labs.mode) throw new Error(labs.err || 'Still loading. Try again in a moment.'); };

export const resultKey = (r) => `${r.marker || r.name}|${r.unit}`;

// Adds results to the draw on `date`; a marker already there is replaced.
export async function saveDraw(date, lab, results) {
  assertOnline();
  const old = labs.draws.find((d) => d.date === date);
  const merged = new Map((old ? old.data.results : []).map((r) => [resultKey(r), r]));
  for (const { issues, ...r } of results) merged.set(resultKey(r), { ...r, lab });
  const draw = {
    date, updatedAt: Date.now(),
    data: { v: 1, labs: [...new Set([...(old ? old.data.labs : []), lab].filter(Boolean))], results: [...merged.values()] },
  };
  if (labs.mode === 'cloud') await putDraw(draw);
  const next = [...labs.draws.filter((d) => d.date !== date), draw].sort(byDateDesc);
  if (labs.mode === 'local') saveLocal(LABS_KEY, next);
  labs.draws = next;
}

export async function deleteDraw(date) {
  assertOnline();
  if (labs.mode === 'cloud') await api(`/records/lab/${date}`, { method: 'DELETE' });
  if (labs.mode !== 'demo') saveLocal(LABS_KEY, localDraws().filter((d) => d.date !== date));
  labs.draws = labs.draws.filter((d) => d.date !== date);
}

// Draws added before private storage existed: copy them over, then drop the browser copy.
export async function sendUnsent() {
  for (const d of localDraws()) {
    const there = labs.draws.find((x) => x.date === d.date);
    if (!there || there.updatedAt === d.updatedAt) { await putDraw(d); continue; }
    // that day is already in storage: only add what it lacks
    const have = new Set(there.data.results.map(resultKey));
    const extra = d.data.results.filter((r) => !have.has(resultKey(r)));
    if (extra.length) await saveDraw(d.date, d.data.labs[0] || '', extra);
  }
  if (labs.whoop.length) await putWhoop(labs.whoop);
  clearLocalLabs();
  await loadLabs(true);
}

async function putWhoop(days) {
  const rows = days.flatMap((d) => Object.entries(WHOOP_METRICS).filter(([k]) => d[k] != null).map(([k, metric]) => ({ date: d.date, metric, value: d[k] })));
  for (let i = 0; i < rows.length; i += 2000) {
    const r = await api('/metrics', { method: 'PUT', body: JSON.stringify({ source: 'whoop', rows: rows.slice(i, i + 2000) }) });
    if (r.missing || r.status) throw new Error('Your private storage didn’t accept the Whoop history.');
  }
}
export async function saveWhoop(days) {
  assertOnline();
  const all = new Map(labs.whoop.map((d) => [d.date, d]));
  for (const d of days) all.set(d.date, d);
  const next = [...all.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (labs.mode === 'cloud') { await putWhoop(days); await loadDaily(); return; }
  if (labs.mode === 'local') saveLocal(WHOOP_KEY, next);
  labs.whoop = next;
}

export const hasLocalLabs = () => !!(store.get(LABS_KEY) || store.get(WHOOP_KEY));
export function clearLocalLabs() { store.del(LABS_KEY); store.del(WHOOP_KEY); }
