// Reads what the scoreboard needs from the site's own /api, and saves what is
// typed in: readings and DEXA scans as records of kind `measurement`, and the birth year and
// sex that some targets depend on as the setting `scoreboard`.
import { isoDate, addDays, parseIso } from '../app/util.js';
import { call } from '../app/private-api.js';
import { METRICS, HISTORY_DAYS } from './model.js';

const records = async (kind) => (await call(`./api/records/${kind}`)).body.records || [];
async function put(url, date, data, updatedAt = Date.now()) {
  const { status, body } = await call(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, updatedAt, data }),
  });
  if (status === 409) throw new Error('This was changed on another device. Reload, then try again.');
  if (!body.saved) throw new Error('That didn’t save. Try again.');
}

export function siteStorage() {
  let last = 0; // updatedAt of the profile this page is based on
  return {
    async load(today) {
      const from = isoDate(addDays(parseIso(today), -HISTORY_DAYS));
      const [labs, typed, metrics, profile, sync] = await Promise.all([
        records('lab'), records('measurement'),
        call(`./api/metrics?from=${from}&to=${today}&metric=${METRICS.join(',')}`).then((r) => r.body.rows || []),
        call('./api/records/setting/scoreboard').then((r) => (r.status === 200 ? r.body : null)),
        call('./api/status').then((r) => r.body.state),
      ]);
      last = profile ? profile.updatedAt : 0;
      return { labs, typed, metrics, profile: profile && profile.data, sync };
    },
    addReading: ({ date, ...data }) => put(`./api/records/measurement/${data.type}-${date}-${Date.now().toString(36)}`, date, { v: 1, ...data }),
    deleteReading: (id) => call(`./api/records/measurement/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    saveProfile: (profile) => put('./api/records/setting/scoreboard', null, profile, Math.max(Date.now(), last + 1)),
  };
}
