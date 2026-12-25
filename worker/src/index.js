import { whoIs } from './access.js';
import { seal } from './vault.js';
import { accessToken, SignInNeeded } from './google.js';
import { getState, setState, upsertMetrics, SYNC_SOURCE } from './db.js';
import { syncRecent, tick, status, localToday, shiftDay, RECENT_DAYS } from './sync.js';
import { planReply, planTick, subscribe, unsubscribe, sendTest } from './plan.js';

const MAX_RECORD_BYTES = 500 * 1024;
const MAX_ROWS = 2000;
const MAX_DAYS = 3700;
const SYNC_KINDS = new Set(['sleep', 'workout']); // written only by the sync
const SERVICE_PATHS = new Set(['/api/daily', '/api/metrics', '/api/status']); // all a service token may read

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => { throw new HttpError(400, msg); };

const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (body, code = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status: code, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
});

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const isName = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s);
const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s);

function range(q, { required = true } = {}) {
  const from = q.get('from'), to = q.get('to');
  if (!required && from == null && to == null) return null;
  if (!isDay(from) || !isDay(to) || from > to) bad('from and to must be dates (YYYY-MM-DD), in order');
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > MAX_DAYS) bad(`a range can cover at most ${MAX_DAYS} days`);
  return { from, to };
}

async function readBody(request, limit = 1024 * 1024) {
  const buf = await request.arrayBuffer();
  if (buf.byteLength > limit) throw new HttpError(413, 'too large');
  let body;
  try { body = JSON.parse(new TextDecoder().decode(buf)); } catch { bad('not valid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('expected a JSON object');
  return body;
}

async function queryMetrics(db, q, { from, to }) {
  const names = q.get('metric') ? q.get('metric').split(',') : null;
  if (names && !names.every(isName)) bad('unknown metric name');
  const source = q.get('source');
  if (source != null && !isName(source)) bad('unknown source');
  const { results } = await db.prepare(`
    SELECT date, metric, source, value FROM daily_metrics
    WHERE date BETWEEN ?1 AND ?2
      AND (?3 IS NULL OR metric IN (SELECT value FROM json_each(?3)))
      AND (?4 IS NULL OR source = ?4)
    ORDER BY date, metric, source
  `).bind(from, to, names && JSON.stringify(names), source).all();
  return results;
}

async function putMetrics(db, body) {
  const { source, rows } = body;
  if (!isName(source) || source === SYNC_SOURCE) bad('source must be a name other than google-health');
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) bad(`rows must hold 1 to ${MAX_ROWS} items`);
  for (const r of rows) if (!r || !isDay(r.date) || !isName(r.metric) || !Number.isFinite(r.value)) bad('each row needs date, metric and a number');
  await upsertMetrics(db, source, rows, Date.now()).run();
  return reply({ saved: rows.length });
}

// One row for every day in the range, so a gap shows as empty, never as zero.
async function daily(env, q) {
  const { from, to } = range(q);
  if (!q.get('source')) q.set('source', SYNC_SOURCE);
  const found = await queryMetrics(env.DB, q, { from, to });
  const columns = [...new Set(found.map((r) => r.metric))].sort();
  const byDay = new Map();
  for (const r of found) {
    if (!byDay.has(r.date)) byDay.set(r.date, {});
    byDay.get(r.date)[r.metric] = r.value;
  }
  const rows = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) {
    const vals = byDay.get(d) || {};
    rows.push({ date: d, ...Object.fromEntries(columns.map((c) => [c, vals[c] ?? null])) });
  }
  if (q.get('format') === 'csv') {
    const csv = [['date', ...columns], ...rows.map((r) => [r.date, ...columns.map((c) => r[c] ?? '')])]
      .map((r) => r.join(',')).join('\r\n');
    return new Response(csv, { headers: { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8' } });
  }
  const { state, lastSyncAt } = await status(env);
  return reply({ columns, rows, sync: { state, lastSyncAt } });
}

// `data` is already JSON text, so it is passed through rather than re-parsed.
const recordJson = (r) => `{"id":${JSON.stringify(r.id)},"date":${JSON.stringify(r.date)},"source":${JSON.stringify(r.source)},"updatedAt":${r.updated_at},"data":${r.data}}`;

async function records(request, env, q, [kind, id, ...rest]) {
  const db = env.DB;
  const { method } = request;
  if (!isName(kind) || rest.length || (id !== undefined && !isId(id))) throw new HttpError(404, 'not found');
  const stored = () => db.prepare('SELECT * FROM records WHERE kind = ? AND id = ?').bind(kind, id).first();

  if (method === 'GET' && id === undefined) {
    const r = range(q, { required: false });
    const { results } = await db.prepare(`
      SELECT * FROM records WHERE kind = ?1 AND (?2 IS NULL OR date BETWEEN ?2 AND ?3) ORDER BY date, id
    `).bind(kind, r && r.from, r && r.to).all();
    return reply(`{"records":[${results.map(recordJson).join(',')}]}`);
  }
  if (id === undefined) throw new HttpError(405, 'name a record');
  if (method === 'GET') {
    const row = await stored();
    if (!row) throw new HttpError(404, 'not found');
    return reply(recordJson(row));
  }
  if (SYNC_KINDS.has(kind)) throw new HttpError(403, 'only the sync writes these');
  if (method === 'DELETE') {
    const { meta } = await db.prepare('DELETE FROM records WHERE kind = ? AND id = ?').bind(kind, id).run();
    return reply({ deleted: meta.changes > 0 });
  }
  if (method !== 'PUT') throw new HttpError(405, 'method not allowed');
  const { date = null, updatedAt, data } = await readBody(request, MAX_RECORD_BYTES);
  if (date !== null && !isDay(date)) bad('date must be YYYY-MM-DD or null');
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) bad('updatedAt must be a time in ms');
  if (data === undefined) bad('data is missing');
  // A device whose clock runs ahead mustn't lock out later edits from others.
  const at = Math.min(Math.round(updatedAt), Date.now());
  const { meta } = await db.prepare(`
    INSERT INTO records (kind, id, date, source, updated_at, data) VALUES (?1, ?2, ?3, 'app', ?4, ?5)
    ON CONFLICT (kind, id) DO UPDATE SET
      date = excluded.date, source = excluded.source, updated_at = excluded.updated_at, data = excluded.data
    WHERE excluded.updated_at >= records.updated_at
  `).bind(kind, id, date, at, JSON.stringify(data)).run();
  if (meta.changes > 0) return reply({ saved: true, updatedAt: at });
  const row = await stored();
  return reply(`{"saved":false,"record":${row ? recordJson(row) : 'null'}}`, 409);
}

async function connect(env, body) {
  const { clientId, clientSecret, refreshToken, timeZone } = body;
  if (![clientId, refreshToken, timeZone].every((s) => typeof s === 'string' && s && s.length < 4096)) bad('missing sign-in details');
  if (clientSecret != null && typeof clientSecret !== 'string') bad('missing sign-in details');
  try { localToday(timeZone); } catch { bad('unknown time zone'); }
  const google = { clientId, clientSecret: clientSecret || '', refreshToken };
  try { await accessToken(google); } catch (e) {
    throw new HttpError(e instanceof SignInNeeded ? 400 : 502, `Google didn't accept this sign-in (${e.message}).`);
  }
  const db = env.DB;
  const key = await seal(env, google);
  const writes = [
    setState(db, 'connection', { key, timeZone, connectedAt: Date.now() }),
    setState(db, 'status', { lastSyncAt: (await getState(db, 'status'))?.lastSyncAt }), // drops old failures
  ];
  // Signing in again keeps history progress; only a first connection starts it.
  if (!await getState(db, 'backfill')) {
    const from = isDay(env.BACKFILL_FROM) ? env.BACKFILL_FROM : '2023-01-01';
    writes.push(setState(db, 'backfill', { from, nextTo: shiftDay(localToday(timeZone), -RECENT_DAYS), done: false }));
  }
  await db.batch(writes);
  await syncRecent(env);
  return reply(await status(env));
}

async function disconnect(env, { erase }) {
  const db = env.DB;
  const writes = [db.prepare("DELETE FROM sync_state WHERE key = 'connection'")];
  if (erase === true) {
    writes.push(
      db.prepare("DELETE FROM sync_state WHERE key NOT IN ('push', 'push_keys')"), // phones stay subscribed
      db.prepare('DELETE FROM daily_metrics WHERE source = ?').bind(SYNC_SOURCE),
      db.prepare('DELETE FROM records WHERE source = ?').bind(SYNC_SOURCE),
    );
  }
  await db.batch(writes);
  return reply(await status(env));
}

async function morningPlan(env, q) {
  if (!isDay(q.get('date'))) bad('date must be YYYY-MM-DD');
  return reply(await planReply(env, q.get('date')));
}
async function pushOn(env, body, site) {
  const problem = await subscribe(env, body, site);
  if (problem) bad(problem);
  return reply({ saved: true });
}
async function pushTest(env, { endpoint, date }) {
  if (!isDay(date)) bad('date must be YYYY-MM-DD');
  if (!await sendTest(env, endpoint, date)) throw new HttpError(502, 'the notification didn’t go through');
  return reply({ sent: true });
}

async function api(request, env) {
  const url = new URL(request.url);
  const { method } = request;
  const path = url.pathname;
  if (!path.startsWith('/api/')) throw new HttpError(404, 'not found'); // a site file that doesn't exist
  const who = await whoIs(request, env);
  if (!who) throw new HttpError(401, 'sign in first');
  if (who === 'service' && (method !== 'GET' || !SERVICE_PATHS.has(path))) throw new HttpError(403, 'read-only access');
  if (method !== 'GET') {
    // Another website must not be able to write using this browser's login.
    if (request.headers.get('Origin') !== url.origin) throw new HttpError(403, 'wrong origin');
    if (method !== 'DELETE' && !/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) {
      throw new HttpError(415, 'send JSON');
    }
  }
  const q = url.searchParams;
  switch (`${method} ${path}`) {
    case 'GET /api/status': return reply(await status(env));
    case 'GET /api/daily': return daily(env, q);
    case 'GET /api/metrics': return reply({ rows: await queryMetrics(env.DB, q, range(q)) });
    case 'PUT /api/metrics': return putMetrics(env.DB, await readBody(request));
    case 'POST /api/sync/connect': return connect(env, await readBody(request));
    case 'POST /api/sync/disconnect': return disconnect(env, await readBody(request));
    case 'POST /api/sync/run': await syncRecent(env); return reply(await status(env));
    case 'GET /api/plan': return morningPlan(env, q);
    case 'POST /api/push/subscribe': return pushOn(env, await readBody(request), url.origin);
    case 'POST /api/push/unsubscribe': await unsubscribe(env, (await readBody(request)).endpoint); return reply({ saved: true });
    case 'POST /api/push/test': return pushTest(env, await readBody(request));
    default:
  }
  if (path.startsWith('/api/records/')) return records(request, env, q, path.slice('/api/records/'.length).split('/'));
  throw new HttpError(404, 'not found');
}

export default {
  async fetch(request, env) {
    try {
      return await api(request, env);
    } catch (e) {
      if (e instanceof HttpError) return reply({ error: e.message }, e.status);
      console.error('api error:', e.message); // never the request body: it may hold keys or health data
      return reply({ error: 'something went wrong' }, 500);
    }
  },
  async scheduled(event, env) {
    if (!await planTick(env, event.scheduledTime)) await tick(env, event.scheduledTime);
  },
};
