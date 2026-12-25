// Reads everything the packet needs from the site's own /api. Nothing is kept
// in this browser: what the person types is saved to /api/records/visit/packet.
import { isoDate, addDays, parseIso } from '../app/util.js';
import { call } from '../app/private-api.js';
import { METRICS, trendRange, RECENT_DAYS } from './model.js';

const NOTES = './api/records/visit/packet';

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
