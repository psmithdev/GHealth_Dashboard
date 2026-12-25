import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import worker from '../src/index.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const TEAM = 'https://test-team.cloudflareaccess.com';
export const ORIGIN = 'https://dash.example';
export const DAY = 86400000;

const b64u = (x) => Buffer.from(x).toString('base64url');
const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const good = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
const evil = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', good.publicKey), kid: 'k1' };

export async function token(claims = {}, { alg = 'RS256', forged = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64u(JSON.stringify({ alg, kid: 'k1' }))}.${b64u(JSON.stringify({
    iss: TEAM, aud: ['aud-1'], exp: now + 600, iat: now, email: 'me@example.com', ...claims,
  }))}`;
  const sig = await crypto.subtle.sign(rsa.name, (forged ? evil : good).privateKey, Buffer.from(body));
  return `${body}.${b64u(new Uint8Array(sig))}`;
}
export const SERVICE = { email: undefined, common_name: 'abc.access' };

export async function setup() {
  // A real local D1 (Cloudflare's own engine), in memory.
  const proxy = await getPlatformProxy({ configPath: here('./wrangler.test.jsonc'), persist: false });
  const { DB } = proxy.env;
  const sql = readFileSync(here('../migrations/0001_init.sql'), 'utf8').replace(/--.*$/gm, '');
  await DB.batch(sql.split(';').filter((s) => s.trim()).map((s) => DB.prepare(s)));
  const env = {
    DB, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'aud-1', BACKFILL_FROM: '2023-01-01',
    SYNC_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  };
  const call = async (method, path, body, { as, headers } = {}) => {
    const jwt = as === null ? null : as || await token();
    const r = await worker.fetch(new Request(ORIGIN + path, {
      method,
      headers: {
        ...(jwt && { 'Cf-Access-Jwt-Assertion': jwt }),
        ...(method !== 'GET' && { Origin: ORIGIN, 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { /* csv */ }
    return { status: r.status, body: json, text };
  };
  const wipe = () => DB.batch(['daily_metrics', 'records', 'sync_state'].map((t) => DB.prepare(`DELETE FROM ${t}`)));
  return { env, DB, call, wipe, close: () => proxy.dispose() };
}

const civil = (iso) => { const [year, month, day] = iso.split('-').map(Number); return { year, month, day }; };
export const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// Stands in for Google and for Access's public keys. Values are made up.
export function fakeGoogle() {
  const g = { requests: [], refresh: 'good-refresh', fail: {}, sleepStart: 23, dead: false };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (url.href === `${TEAM}/cdn-cgi/access/certs`) return json({ keys: [jwk] });
    g.requests.push(url);
    if (url.host === 'oauth2.googleapis.com') {
      return !g.dead && new URLSearchParams(init.body).get('refresh_token') === g.refresh
        ? json({ access_token: 'at', expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
    }
    if (url.host !== 'health.googleapis.com') throw new Error(`unexpected request to ${url}`);
    const type = url.pathname.match(/dataTypes\/([^/]+)\//)[1];
    if (g.fail[type]) return json({ error: { status: 'FAILED' } }, g.fail[type]);
    if (url.pathname.endsWith(':dailyRollUp')) {
      const { start, end } = JSON.parse(init.body).range;
      const at = ({ date: d }) => Date.UTC(d.year, d.month - 1, d.day);
      if (at(end) - at(start) > 14 * DAY) return json({ error: { status: 'INVALID_ARGUMENT' } }, 400);
      const out = [];
      for (let t = at(start); t < at(end); t += DAY) {
        const civilStartTime = { date: civil(iso(t)) };
        out.push(type === 'active-zone-minutes'
          ? { civilStartTime, activeZoneMinutes: { sumInFatBurnHeartZone: '20', sumInCardioHeartZone: '15', sumInPeakHeartZone: '10' } }
          : type === 'distance' ? { civilStartTime, distance: { millimetersSum: '5000000' } }
            : type === 'time-in-heart-rate-zone'
              ? { civilStartTime, timeInHeartRateZone: { timeInHeartRateZones: [{ heartRateZone: 'LIGHT', duration: '600s' }] } }
              : { civilStartTime, x: { countSum: '1234' } });
      }
      return json({ rollupDataPoints: out });
    }
    // Like the real API, refuse the first filter spelling and accept the second.
    const filter = url.searchParams.get('filter');
    if (!filter) return json({ error: { status: 'NO_FILTER' } }, 400);
    if (!filter.startsWith(`${type.replace(/-/g, '_')}.`)) return json({ error: { status: 'INVALID_ARGUMENT' } }, 400);
    const [lo, hi] = [...filter.matchAll(/"([^"]+)"/g)].map((m) => Date.parse(m[1].length === 19 ? `${m[1]}Z` : m[1]));
    const points = [];
    for (let t = Math.ceil(lo / DAY) * DAY; t < hi; t += DAY) {
      const date = civil(iso(t));
      if (type === 'daily-resting-heart-rate') points.push({ x: { date, beatsPerMinute: '58' } });
      if (type === 'daily-heart-rate-variability') points.push({ x: { date, averageHeartRateVariabilityMilliseconds: 41.5 } });
      if (type === 'weight') points.push({ weight: { weightGrams: 80000, sampleTime: { physicalTime: new Date(t + 15 * 3600000).toISOString(), civilTime: { date, time: { hours: 8 } } } } });
      if (type === 'exercise') points.push({ name: `a/b/w${iso(t)}`, exercise: { exerciseType: 'STRENGTH_TRAINING', activeDuration: '3600s', interval: { civilStartTime: { date, time: { hours: 9 } }, startTime: new Date(t + 9 * 3600000).toISOString(), endTime: new Date(t + 10 * 3600000).toISOString() } } });
      if (type === 'sleep') {
        points.push({ sleep: {
          interval: { startTime: new Date(t - DAY + g.sleepStart * 3600000).toISOString(), endTime: new Date(t + 7 * 3600000).toISOString(), endUtcOffset: '0s', startUtcOffset: '0s' },
          summary: { minutesAsleep: '420', minutesAwake: '30', minutesInSleepPeriod: '450', stagesSummary: [{ type: 'DEEP', minutes: '80' }, { type: 'LIGHT', minutes: '240' }, { type: 'REM', minutes: '100' }] },
        } });
      }
    }
    return json({ dataPoints: points });
  };
  return g;
}
