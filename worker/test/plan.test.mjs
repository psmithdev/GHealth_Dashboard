import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createDecipheriv, hkdfSync, randomBytes, verify, createPublicKey } from 'node:crypto';
import { setup, fakeGoogle, token, SERVICE, DAY, ORIGIN, iso } from './helpers.mjs';
import { planTick } from '../src/plan.js';
import { getState, setState, upsertMetrics } from '../src/db.js';

let t, g, pushes, answer;
before(async () => { t = await setup(); });
after(() => t.close());
beforeEach(async () => {
  await t.wipe();
  g = fakeGoogle();
  pushes = [];
  answer = 201;
  const google = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://web.push.apple.com/')) return google(url, init);
    pushes.push({ url: String(url), headers: init.headers, body: Buffer.from(init.body) });
    return new Response(null, { status: answer });
  };
});

// A pretend phone, which decrypts with Node's own crypto rather than our code.
function phone(name = 'a') {
  const ecdh = createECDH('prime256v1');
  const pub = ecdh.generateKeys(), auth = randomBytes(16);
  return {
    sub: { endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } },
    read(body) {
      const salt = body.subarray(0, 16), theirs = body.subarray(21, 21 + body[20]), data = body.subarray(21 + body[20]);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]);
      const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(theirs), auth, info, 32));
      const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
      const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
      const d = createDecipheriv('aes-128-gcm', cek, nonce);
      d.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
      assert.equal(plain.at(-1), 2);
      return JSON.parse(plain.subarray(0, -1));
    },
  };
}
const today = iso(Date.now());
const at = (hhmm) => Date.parse(`${today}T${hhmm}:00Z`);
const connect = () => t.call('POST', '/api/sync/connect', { clientId: 'c', clientSecret: 's', refreshToken: 'good-refresh', timeZone: 'UTC' });
const turnOn = (p, time = '07:00') => t.call('POST', '/api/push/subscribe', { subscription: p.sub, time });
const lastTry = async (ms) => setState(t.DB, 'status', { ...await getState(t.DB, 'status'), lastTryAt: ms }).run();
const history = () => upsertMetrics(t.DB, 'google-health', Array.from({ length: 30 }, (_, i) => iso(Date.now() - (i + 10) * DAY))
  .flatMap((date) => [{ date, metric: 'hrv_ms', value: 41.5 }, { date, metric: 'resting_hr_bpm', value: 58 }]), 1).run();

test('the plan is built from what the sync saved', async () => {
  await connect();
  await history();
  await t.call('PUT', `/api/records/checkin/${iso(Date.now() - 2 * DAY)}`, { date: iso(Date.now() - 2 * DAY), updatedAt: 1, data: { habits: { gym: true } } });
  const { body } = await t.call('GET', `/api/plan?date=${today}`);
  assert.equal(body.plan.ready, true);
  assert.deepEqual(body.plan.signals.map((s) => s.value), ['7h 0m', '42 ms', '58 bpm']);
  assert.equal(body.plan.bedtime.wake, '7:00 AM');
  assert.equal(body.plan.week.strengthDays, 7); // made-up strength session every day
  assert.equal(body.plan.level, 'easy'); // so no fourth hard day in a row
  assert.equal(body.sync.state, 'ok');

  await t.call('PUT', `/api/records/feel/${today}`, { date: today, updatedAt: 1, data: { feel: 'sick' } });
  assert.equal((await t.call('GET', `/api/plan?date=${today}`)).body.plan.level, 'recover');
});

test('only a signed-in person can use it', async () => {
  const as = await token(SERVICE);
  assert.equal((await t.call('GET', `/api/plan?date=${today}`, undefined, { as })).status, 403);
  assert.equal((await t.call('GET', `/api/plan?date=${today}`, undefined, { as: null })).status, 401);
  assert.equal((await t.call('GET', '/api/plan?date=nope')).status, 400);
});

test('only real push services and sensible times are accepted', async () => {
  const p = phone();
  for (const endpoint of ['https://evil.example/x', 'http://web.push.apple.com/x', 'https://web.push.apple.com.evil.example/x', 'https://push.apple.com:8443/x', 'nope']) {
    assert.equal((await turnOn({ sub: { ...p.sub, endpoint } })).status, 400, endpoint);
  }
  assert.equal((await turnOn(p, '23:00')).status, 400);
  assert.equal((await turnOn(p)).status, 200);
});

test('syncs first, then sends one readable, signed notification', async () => {
  await connect();
  const p = phone();
  await turnOn(p);
  await lastTry(at('03:00'));
  assert.equal(await planTick(t.env, at('06:30')), false); // too early
  const before = g.requests.length;
  assert.equal(await planTick(t.env, at('06:45')), true);
  assert.ok(g.requests.length > before && !pushes.length);

  await lastTry(at('06:45'));
  assert.equal(await planTick(t.env, at('07:00')), true);
  assert.equal(pushes.length, 1);
  const m = p.read(pushes[0].body);
  assert.match(m.title, /today$/);
  assert.match(m.body, /Bed by/);

  const [, jwt, k] = pushes[0].headers.Authorization.match(/^vapid t=(.+), k=(.+)$/);
  const [h, c, s] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, ORIGIN);
  assert.ok(claims.exp - Date.now() / 1000 < 86400);
  const raw = Buffer.from(k, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));

  assert.equal(await planTick(t.env, at('07:15')), false); // once a day
});

test('waits for the night, then says so', async () => {
  await connect();
  const p = phone();
  await turnOn(p);
  const forget = () => t.DB.prepare("DELETE FROM daily_metrics WHERE date = ? AND metric = 'sleep_asleep_min'").bind(today).run();
  await forget();
  await lastTry(at('07:00'));
  g.fail.sleep = 503;
  await planTick(t.env, at('07:15'));
  assert.equal(pushes.length, 0);
  await planTick(t.env, at('10:00'));
  assert.match(p.read(pushes[0].body).title, /No sleep data/);
});

test('a failed send is retried, and a phone that left is dropped', async () => {
  await connect();
  await turnOn(phone());
  await lastTry(at('07:00'));
  answer = 500;
  await planTick(t.env, at('07:00'));
  answer = 410;
  await planTick(t.env, at('07:15'));
  assert.equal(pushes.length, 2);
  assert.deepEqual((await getState(t.DB, 'push')).subs, []);
  assert.equal(await planTick(t.env, at('07:30')), false);
});

test('an expired Google sign-in is reported once', async () => {
  await connect();
  const p = phone();
  await turnOn(p);
  await setState(t.DB, 'status', { state: 'needs_signin', lastTryAt: at('01:00') }).run();
  await planTick(t.env, at('07:00'));
  await planTick(t.env, at('07:15'));
  assert.equal(pushes.length, 1);
  assert.match(p.read(pushes[0].body).title, /sign-in/);
});

test('the test button works, turning off stops it, and keys stay private', async () => {
  const p = phone();
  await turnOn(p);
  assert.equal((await t.call('POST', '/api/push/test', { endpoint: p.sub.endpoint, date: today })).status, 200);
  assert.equal(p.read(pushes[0].body).title, 'Notifications work');
  await t.call('POST', '/api/push/subscribe', { subscription: p.sub }); // what each page visit does
  assert.equal((await getState(t.DB, 'push')).subs.length, 1);
  const { text } = await t.call('GET', `/api/plan?date=${today}`);
  assert.ok(!text.includes('web.push.apple.com') && !text.includes('"key"'));
  await t.call('POST', '/api/push/unsubscribe', { endpoint: p.sub.endpoint });
  assert.equal((await t.call('POST', '/api/push/test', { endpoint: p.sub.endpoint, date: today })).status, 502);
});
