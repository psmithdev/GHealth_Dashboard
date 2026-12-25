// A small Google Health client for the sync. The browser has its own
// (js/app/api.js) tied to local storage; both share the parsing code.
import { civilDate } from '../../js/app/util.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://health.googleapis.com/v4/users/me/dataTypes';

export class SignInNeeded extends Error {}

export async function accessToken({ clientId, clientSecret, refreshToken }) {
  const form = { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId };
  if (clientSecret) form.client_secret = clientSecret;
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(form) });
  const j = await r.json().catch(() => ({}));
  if (j.error === 'invalid_grant') throw new SignInNeeded('Google no longer accepts the saved sign-in');
  if (!r.ok || !j.access_token) throw new Error(`Google sign-in: ${j.error || `HTTP ${r.status}`}`);
  return j.access_token;
}

export function client(token, filterChoice) {
  async function call(path, body) {
    const r = await fetch(`${API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const err = new Error((j.error && (j.error.status || j.error.message)) || `HTTP ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return {
    async rollup(type, from, endEx) {
      const j = await call(`${type}/dataPoints:dailyRollUp`, {
        range: { start: { date: civilDate(from) }, end: { date: civilDate(endEx) } }, windowSizeDays: 1,
      });
      return j.rollupDataPoints || j.dataPoints || [];
    },
    // The API accepts only one of several filter spellings per type. Try them
    // in turn and remember the winner in filterChoice (saved between runs).
    async list(type, filters, { pageSize = 1000, maxPages = 4 } = {}) {
      const page = (filter, pageToken) => call(`${type}/dataPoints?${new URLSearchParams({
        pageSize, filter, ...(pageToken && { pageToken }),
      })}`);
      const known = filterChoice[type];
      const order = [...filters.keys()].sort((a, b) => (b === known) - (a === known));
      let first, used;
      for (const i of order) {
        try { first = await page(filters[i]); used = i; break; } catch (e) {
          if (e.status !== 400 || i === order.at(-1)) throw e;
        }
      }
      filterChoice[type] = used;
      const out = [...(first.dataPoints || [])];
      let next = first.nextPageToken;
      for (let n = 1; next && n < maxPages; n++) {
        const p = await page(filters[used], next);
        out.push(...(p.dataPoints || []));
        next = p.nextPageToken;
      }
      out.truncated = !!next;
      return out;
    },
  };
}
