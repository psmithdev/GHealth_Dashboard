// Reads everything the packet needs from the site's own /api. Nothing is kept
// in this browser: what the person types is saved to /api/records/visit/packet.
import { isoDate, addDays, parseIso } from '../app/util.js';
import { METRICS, trendRange, RECENT_DAYS } from './model.js';

const NOTES = './api/records/visit/packet';

async function call(url, options = {}) {
  let res;
  try {
    // manual: an expired login answers with a redirect to the login page
    res = await fetch(url, { cache: 'no-store', redirect: 'manual', ...options });
  } catch { throw new Error('Couldn’t reach your private storage. Check your connection and reload.'); }
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) throw new Error('Your sign-in to this site has expired. Reload the page.');
  const body = await res.json().catch(() => null);
  if (!body) throw new Error('This site has no private storage, which the packet reads from.');
  if (!res.ok && res.status !== 404 && res.status !== 409) throw new Error('Your private storage answered with an error. Reload to try again.');
  return { status: res.status, body };
}
const records = async (path) => (await call(`./api/records/${path}`)).body.records || [];
const one = async (url) => { const { status, body } = await call(url); return status === 200 ? body : null; };

export function siteStorage() {
  let last = 0; // updatedAt of the copy this page is based on
  return {
    async load(today) {
      const { from, to } = trendRange(today);
      const recent = isoDate(addDays(parseIso(today), -RECENT_DAYS));
      const [labs, metrics, items, checkins, notes] = await Promise.all([
        records('lab'),
        call(`./api/metrics?from=${from}&to=${to}&metric=${METRICS.map((m) => m.id).join(',')}`).then((r) => r.body.rows || []),
        one('./api/records/setting/checkin'),
        records(`checkin?from=${recent}&to=${to}`),
        one(NOTES),
      ]);
      last = notes ? notes.updatedAt : 0;
      return { labs, metrics, items: items && items.data, checkins, notes: notes && notes.data };
    },
    async save(notes) {
      const updatedAt = Math.max(Date.now(), last + 1);
      const { status, body } = await call(NOTES, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: null, updatedAt, data: notes }),
      });
      if (status === 409) throw new Error('This packet was changed on another device. Copy anything you just typed, then reload.');
      if (!body.saved) throw new Error('Your last change didn’t save. Try again.');
      last = body.updatedAt || updatedAt;
      return 'Saved to your private storage';
    },
  };
}
