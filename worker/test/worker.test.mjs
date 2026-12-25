import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, fakeGoogle, token, SERVICE, DAY, iso } from './helpers.mjs';
import { tick } from '../src/sync.js';
import { getState, setState } from '../src/db.js';

let t, g;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(async () => { await t.wipe(); g = fakeGoogle(); });

const signIn = { clientId: 'cid', clientSecret: 'very-secret', refreshToken: 'good-refresh', timeZone: 'UTC' };
const turnOn = () => t.call('POST', '/api/sync/connect', signIn);
const today = () => iso(Date.now());
const count = async (sql) => (await t.DB.prepare(sql).first()).n;

test('no valid Access login, no data', async () => {
  const hour = Math.floor(Date.now() / 1000) - 3600;
  const bad = {
    'no token': null,
    garbage: 'a.b.c',
    'forged signature': await token({}, { forged: true }),
    'alg none': await token({}, { alg: 'none' }),
    'other application': await token({ aud: ['aud-2'] }),
    'other team': await token({ iss: 'https://evil.cloudflareaccess.com' }),
    expired: await token({ exp: hour }),
    'no identity': await token({ email: undefined }),
  };
  for (const [name, as] of Object.entries(bad)) assert.equal((await t.call('GET', '/api/status', undefined, { as })).status, 401, name);
  assert.equal((await t.call('GET', '/api/status')).status, 200);
});

test('stays shut when Access is not configured', async () => {
  const aud = t.env.ACCESS_AUD;
  t.env.ACCESS_AUD = '';
  assert.equal((await t.call('GET', '/api/status')).status, 401);
  t.env.ACCESS_AUD = aud;
});

test('a service token reads daily numbers and nothing else', async () => {
  const as = await token(SERVICE);
  assert.equal((await t.call('GET', '/api/daily?from=2026-01-01&to=2026-01-02', undefined, { as })).status, 200);
  assert.equal((await t.call('GET', '/api/records/checkin', undefined, { as })).status, 403);
  assert.equal((await t.call('PUT', '/api/records/checkin/a', { updatedAt: 1, data: {} }, { as })).status, 403);
  assert.equal((await t.call('POST', '/api/sync/disconnect', { erase: true }, { as })).status, 403);
});

test('other websites cannot write', async () => {
  const body = { updatedAt: 1, data: {} };
  assert.equal((await t.call('PUT', '/api/records/checkin/a', body, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await t.call('PUT', '/api/records/checkin/a', body, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
});

test('turning on saves recent days and never exposes the key', async () => {
  const r = await turnOn();
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'ok', JSON.stringify(r.body));
  assert.deepEqual(r.body.problems, []);
  const stored = (await t.DB.prepare('SELECT * FROM sync_state').all()).results.map((x) => x.value).join();
  for (const s of ['very-secret', 'good-refresh']) assert.ok(!stored.includes(s) && !r.text.includes(s));

  const { body } = await t.call('GET', `/api/daily?from=${iso(Date.now() - 9 * DAY)}&to=${today()}`);
  assert.equal(body.rows.length, 10);
  const d = body.rows[4];
  assert.equal(d.steps, 1234);
  assert.equal(d.active_zone_min, 45);
  assert.equal(d.distance_km, 5);
  assert.equal(d.weight_kg, 80);
  assert.equal(d.resting_hr_bpm, 58);
  assert.equal(d.hrv_ms, 41.5);
  assert.equal(d.sleep_asleep_min, 420);
  assert.equal(d.hr_zone_light_min, 10);
  assert.ok(body.sync.lastSyncAt);
  assert.ok((await t.call('GET', '/api/records/sleep')).body.records.length >= 9);
  assert.ok((await t.call('GET', '/api/records/workout')).body.records.length >= 9);
});

test('a refused Google sign-in is not stored', async () => {
  assert.equal((await t.call('POST', '/api/sync/connect', { ...signIn, refreshToken: 'nope' })).status, 400);
  assert.equal((await t.call('GET', '/api/status')).body.state, 'off');
});

test('syncing twice adds nothing, and a corrected night replaces the old one', async () => {
  await turnOn();
  const metrics = await count('SELECT count(*) n FROM daily_metrics');
  const sleeps = await count("SELECT count(*) n FROM records WHERE kind = 'sleep'");
  g.sleepStart = 22;
  await t.call('POST', '/api/sync/run', {});
  assert.equal(await count('SELECT count(*) n FROM daily_metrics'), metrics);
  assert.equal(await count("SELECT count(*) n FROM records WHERE kind = 'sleep'"), sleeps);
});

test('one failing type does not block the rest and is reported', async () => {
  g.fail = { weight: 503, floors: 403 };
  const { body } = await turnOn();
  assert.equal(body.state, 'retrying');
  assert.equal(body.lastSyncAt, null);
  assert.equal(body.problems.length, 2);
  assert.ok(await count("SELECT count(*) n FROM daily_metrics WHERE metric = 'steps'"));
  g.fail = { floors: 403 }; // a type this account doesn't have isn't a failure
  assert.equal((await t.call('POST', '/api/sync/run', {})).body.state, 'ok');
});

test('an expired Google sign-in stops the schedule until reconnected', async () => {
  await turnOn();
  g.dead = true;
  assert.equal((await t.call('POST', '/api/sync/run', {})).body.state, 'needs_signin');
  g.requests.length = 0;
  assert.equal(await tick(t.env, Date.now() + DAY), 'needs_signin');
  assert.equal(g.requests.length, 0);
  g.dead = false;
  assert.equal((await turnOn()).body.state, 'ok');
});

test('the schedule syncs when due, and otherwise fills in history to the start date', async () => {
  t.env.BACKFILL_FROM = iso(Date.now() - 40 * DAY);
  await turnOn();
  t.env.BACKFILL_FROM = '2023-01-01';
  g.requests.length = 0;
  assert.equal(await tick(t.env), 'history');
  assert.ok(g.requests.length <= 45, `${g.requests.length} requests; the free plan allows 50`);
  for (let i = 0; i < 3; i++) await tick(t.env);
  const { history } = (await t.call('GET', '/api/status')).body;
  assert.equal(history.done, true);
  assert.equal(await count("SELECT count(*) n FROM daily_metrics WHERE metric = 'steps'"), 41);
  g.requests.length = 0;
  await tick(t.env);
  assert.equal(g.requests.length, 0);
  assert.equal(await tick(t.env, Date.now() + DAY / 4), 'recent');
});

test('a long outage sends history back over the gap', async () => {
  await turnOn();
  await setState(t.DB, 'backfill', { from: '2023-01-01', nextTo: '2022-12-31', done: true }).run();
  await setState(t.DB, 'status', { state: 'needs_signin', lastSyncAt: Date.now() - 30 * DAY }).run();
  await turnOn();
  const bf = await getState(t.DB, 'backfill');
  assert.equal(bf.done, false);
  assert.equal(bf.nextTo, iso(Date.now() - 10 * DAY));
  assert.equal(bf.from, iso(Date.now() - 40 * DAY));
});

test('records: newest edit wins, ranges, settings, delete', async () => {
  const path = '/api/records/checkin/2026-12-24';
  const day = (updatedAt, note) => ({ date: '2026-12-24', updatedAt, data: { note } });
  assert.deepEqual((await t.call('PUT', path, day(2000, 'new "é"'))).body, { saved: true, updatedAt: 2000 });
  const stale = await t.call('PUT', path, day(1000, 'old'));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.record.data.note, 'new "é"');
  assert.equal((await t.call('GET', path)).body.data.note, 'new "é"');
  assert.equal((await t.call('GET', '/api/records/checkin?from=2026-12-01&to=2026-12-31')).body.records.length, 1);
  assert.equal((await t.call('GET', '/api/records/checkin?from=2026-11-01&to=2026-11-30')).body.records.length, 0);
  // a clock running ahead doesn't lock the record
  await t.call('PUT', path, day(Date.now() + 365 * DAY, 'future'));
  assert.equal((await t.call('PUT', path, day(Date.now() + 1000, 'after'))).status, 200);
  assert.equal((await t.call('PUT', '/api/records/setting/checkin', { updatedAt: 5, data: ['a'] })).status, 200);
  assert.equal((await t.call('DELETE', path)).body.deleted, true);
  assert.equal((await t.call('GET', path)).status, 404);
  assert.equal((await t.call('PUT', '/api/records/sleep/1', day(1, 'x'))).status, 403);
  assert.equal((await t.call('PUT', '/api/records/checkin/x', { date: '2026-02-31', updatedAt: 1, data: 1 })).status, 400);
});

test('imports keep their own source; CSV leaves gaps blank', async () => {
  const rows = [{ date: '2024-01-01', metric: 'hrv_ms', value: 50 }, { date: '2024-01-03', metric: 'hrv_ms', value: 0 }];
  assert.equal((await t.call('PUT', '/api/metrics', { source: 'google-health', rows })).status, 400);
  assert.equal((await t.call('PUT', '/api/metrics', { source: 'whoop', rows })).body.saved, 2);
  assert.equal((await t.call('GET', '/api/metrics?from=2024-01-01&to=2024-01-31&metric=hrv_ms,steps')).body.rows.length, 2);
  const csv = await t.call('GET', '/api/daily?from=2024-01-01&to=2024-01-03&source=whoop&format=csv');
  assert.equal(csv.text, 'date,hrv_ms\r\n2024-01-01,50\r\n2024-01-02,\r\n2024-01-03,0');
  assert.equal((await t.call('GET', '/api/daily?from=2024-01-03&to=2024-01-01')).status, 400);
});

test('turning off removes the key; erasing removes only synced data', async () => {
  await turnOn();
  await t.call('PUT', '/api/records/checkin/a', { updatedAt: 1, data: {} });
  assert.equal((await t.call('POST', '/api/sync/disconnect', {})).body.state, 'off');
  assert.equal(await getState(t.DB, 'connection'), null);
  assert.ok(await count('SELECT count(*) n FROM daily_metrics'));
  await t.call('POST', '/api/sync/disconnect', { erase: true });
  assert.equal(await count('SELECT count(*) n FROM daily_metrics'), 0);
  assert.equal(await count('SELECT count(*) n FROM records'), 1);
});
