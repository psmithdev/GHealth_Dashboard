// Where check-ins live. The page only uses this interface:
//   getDays(from, to)           -> [day], ISO dates, inclusive, oldest first
//   putDay(day)                 newest day.updatedAt wins; -> what to tell the person
//   getItems() / putItems(it)   the habit and supplement lists (null if unset)
//
// Everything is written to this browser first, then to the site's own /api
// where the host has one. Whatever /api hasn't confirmed yet (offline, or
// logged before /api existed) is sent the next time it answers. On a plain
// static host there is no /api and entries simply stay in this browser.
import { store } from '../app/util.js';

const DAYS_KEY = 'ghd_checkins'; // {date: day}
const ITEMS_KEY = 'ghd_checkin_items'; // {updatedAt, items}
const SYNCED_KEY = 'ghd_checkin_synced'; // {date or 'items': updatedAt that /api has}

const DAY_URL = './api/records/checkin';
const ITEMS_URL = './api/records/setting/checkin';

// Something newer was already stored, so this save was dropped: reload the day.
export const REPLACED = 'Updated from your other device. Check it and tap again if needed.';
const LOCAL = 'Saved in this browser only';
const REMOTE = 'Saved to your private storage';
const WAITING = 'Saved on this device. It will sync when the connection is back.';
const LOGIN = 'Saved on this device. Reload the page to sign in and sync.';

const pick = (days, from, to) => Object.values(days)
  .filter((d) => d.date >= from && d.date <= to)
  .sort((a, b) => (a.date < b.date ? -1 : 1));

// Read-modify-write in one go, so another open tab's saves aren't lost.
const update = (key, fn) => { const o = store.get(key) || {}; fn(o); store.set(key, o); };
const markSynced = (k, t) => update(SYNCED_KEY, (s) => { s[k] = t; });
const isSynced = (k, t) => (store.get(SYNCED_KEY) || {})[k] === t;

const localDay = (date) => (store.get(DAYS_KEY) || {})[date];
const saveDay = (day) => update(DAYS_KEY, (days) => { days[day.date] = day; });

// A record from /api replaces the local copy unless the local one is newer.
function takeDay(rec) {
  const mine = localDay(rec.date);
  if (mine && mine.updatedAt > rec.updatedAt) return;
  saveDay({ ...rec.data, date: rec.date, updatedAt: rec.updatedAt });
  markSynced(rec.date, rec.updatedAt);
}
function takeItems(rec) {
  const mine = store.get(ITEMS_KEY);
  if (mine && mine.updatedAt > rec.updatedAt) return;
  store.set(ITEMS_KEY, { updatedAt: rec.updatedAt, items: rec.data });
  markSynced('items', rec.updatedAt);
}

class ApiError extends Error {
  constructor(label) { super(label); this.label = label; }
}
// -> {status, body}; throws ApiError when the answer isn't from /api
async function call(url, options = {}) {
  let res;
  try {
    // manual: an expired login answers with a redirect to the login page
    res = await fetch(url, { cache: 'no-store', redirect: 'manual', ...options });
  } catch { throw new ApiError(WAITING); }
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) throw new ApiError(LOGIN);
  if (res.status !== 404 && res.status !== 409 && !res.ok) throw new ApiError(WAITING);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// -> true if the save was kept, false if a newer record replaced it
async function push(url, key, updatedAt, date, data, take, restamp) {
  const { status, body } = await call(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, updatedAt, data }),
  });
  if (status === 409 && body && body.record) { take(body.record); return false; }
  if (!body || !body.saved) throw new ApiError(WAITING);
  // A clock running ahead gets its time lowered; keep the stored one, or this
  // copy would look newer than later edits from other devices.
  const at = body.updatedAt || updatedAt;
  if (at !== updatedAt) restamp(at);
  markSynced(key, at);
  return true;
}
const pushDay = (day) => push(`${DAY_URL}/${day.date}`, day.date, day.updatedAt, day.date, day,
  (rec) => { saveDay({ ...rec.data, date: rec.date, updatedAt: rec.updatedAt }); markSynced(rec.date, rec.updatedAt); },
  (updatedAt) => { if (localDay(day.date).updatedAt === day.updatedAt) saveDay({ ...day, updatedAt }); });
const pushItems = (it) => push(ITEMS_URL, 'items', it.updatedAt, null, it.items,
  (rec) => { store.set(ITEMS_KEY, { updatedAt: rec.updatedAt, items: rec.data }); markSynced('items', rec.updatedAt); },
  (updatedAt) => store.set(ITEMS_KEY, { ...it, updatedAt }));

// Send everything /api hasn't confirmed. -> false if any of it was replaced
async function pushPending() {
  let kept = true;
  const items = store.get(ITEMS_KEY);
  if (items && !isSynced('items', items.updatedAt)) kept = await pushItems(items) && kept;
  for (const day of Object.values(store.get(DAYS_KEY) || {})) {
    if (!isSynced(day.date, day.updatedAt)) kept = await pushDay(day) && kept;
  }
  return kept;
}

// Only a real answer from /api/status decides this; a failed call leaves it open.
let api = null;
async function hasApi() {
  if (api === null) {
    const { status, body } = await call('./api/status');
    api = status === 200 && !!body;
  }
  return api;
}

// Run `fn` against /api if there is one. Failing is fine: the local copy stands.
async function sync(fn) {
  try {
    if (!await hasApi()) return LOCAL;
    return await fn() === false ? REPLACED : REMOTE;
  } catch (e) {
    if (e instanceof ApiError) return e.label;
    throw e;
  }
}

export const siteStorage = {
  async getDays(from, to) {
    await sync(async () => {
      await pushPending();
      const { body } = await call(`${DAY_URL}?from=${from}&to=${to}`);
      for (const rec of (body && body.records) || []) takeDay(rec);
    });
    return pick(store.get(DAYS_KEY) || {}, from, to);
  },
  async putDay(day) {
    saveDay(day);
    return sync(pushPending);
  },
  async getItems() {
    const result = await sync(async () => {
      const { status, body } = await call(ITEMS_URL);
      if (status === 200 && body) takeItems(body);
    });
    const { items } = store.get(ITEMS_KEY) || {};
    // Not knowing the list is different from having none: starting over from the
    // defaults here could overwrite the real one.
    if (!items && result !== LOCAL && result !== REMOTE) throw new Error(result);
    return items || null;
  },
  async putItems(items) {
    const last = (store.get(ITEMS_KEY) || {}).updatedAt || 0;
    store.set(ITEMS_KEY, { updatedAt: Math.max(Date.now(), last + 1), items });
    return sync(pushPending);
  },
};

// ?demo=1: kept in memory, gone on reload
export function memoryStorage(days = {}, items = null) {
  const label = 'Demo: nothing is saved';
  return {
    async getDays(from, to) { return structuredClone(pick(days, from, to)); },
    async putDay(day) { days[day.date] = structuredClone(day); return label; },
    async getItems() { return structuredClone(items); },
    async putItems(it) { items = structuredClone(it); return label; },
  };
}
