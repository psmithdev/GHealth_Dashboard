// The morning game plan: reads what the sync saved, makes the call
// (js/plan/model.js) and sends it to the phone once last night has arrived.
import { buildPlan, planMessage, shiftDay, HISTORY_DAYS, METRICS, FEELS } from '../../js/plan/model.js';
import { getState, setState, SYNC_SOURCE } from './db.js';
import { syncRecent, localToday, status } from './sync.js';
import { pushKeys, send, validSubscription } from './push.js';

const MAX_DEVICES = 5;
const DEFAULT_TIME = '07:00';
const HRV_WAIT = 45; // minutes to give a late HRV reading before sending without it
const GIVE_UP = 180; // minutes after the chosen time to stop waiting for the night
const FRESH_MS = 20 * 60 * 1000;

const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
export const validTime = (s) => typeof s === 'string' && /^\d\d:[0-5]\d$/.test(s) && minutes(s) >= 240 && minutes(s) <= 720;
function localMinutes(timeZone, now) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const get = (type) => Number(p.find((x) => x.type === type).value);
  return get('hour') * 60 + get('minute');
}

export async function loadPlan(db, date) {
  const from = shiftDay(date, -HISTORY_DAYS), fortnight = shiftDay(date, -14), week = shiftDay(date, -7);
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
  const [metrics, sleeps, workouts, gym, feel] = await Promise.all([
    all(`SELECT date, metric, value FROM daily_metrics WHERE source = ?1 AND date BETWEEN ?2 AND ?3
         AND metric IN (SELECT value FROM json_each(?4))`, SYNC_SOURCE, from, date, JSON.stringify(METRICS)),
    all(`SELECT date, json_extract(data, '$.startMs') s, json_extract(data, '$.endMs') e,
           json_extract(data, '$.tzStartOffsetMin') so, json_extract(data, '$.tzOffsetMin') eo
         FROM records WHERE kind = 'sleep' AND date BETWEEN ?1 AND ?2 AND NOT coalesce(json_extract(data, '$.nap'), 0)`, fortnight, date),
    all(`SELECT date, json_extract(data, '$.name') name, json_extract(data, '$.durSec') durSec
         FROM records WHERE kind = 'workout' AND date BETWEEN ?1 AND ?2`, week, date),
    all(`SELECT date FROM records WHERE kind = 'checkin' AND date BETWEEN ?1 AND ?2 AND json_extract(data, '$.habits.gym')`, week, date),
    all(`SELECT json_extract(data, '$.feel') feel FROM records WHERE kind = 'feel' AND id = ?1`, date),
  ]);
  // A night can be saved in pieces: it runs from the first start to the last end.
  const nights = new Map();
  for (const r of sleeps) {
    if (r.s == null || r.e == null || r.eo == null) continue;
    const s = r.s / 60000 + (r.so ?? r.eo), e = r.e / 60000 + r.eo;
    const n = nights.get(r.date);
    nights.set(r.date, n ? { s: Math.min(n.s, s), e: Math.max(n.e, e) } : { s, e });
  }
  return buildPlan({
    date, metrics, workouts,
    nights: [...nights].map(([d, n]) => ({ date: d, bedMin: Math.round(n.s) % 1440, wakeMin: Math.round(n.e) % 1440 })),
    gymDays: gym.map((r) => r.date),
    feel: FEELS.includes(feel[0]?.feel) ? feel[0].feel : null,
  });
}

export async function planReply(env, date) {
  const [plan, { state, lastSyncAt }, push, keys] = await Promise.all([
    loadPlan(env.DB, date), status(env), getState(env.DB, 'push'), pushKeys(env),
  ]);
  return { plan, sync: { state, lastSyncAt }, push: { publicKey: keys.publicKey, time: push?.time || DEFAULT_TIME } };
}

// Turn the notification on for a device, or change its time. → error text or null
export async function subscribe(env, { subscription, time }, site) {
  if (!validSubscription(subscription)) return 'not a push address this site can use';
  if (time !== undefined && !validTime(time)) return 'pick a time between 4:00 AM and noon';
  const push = await getState(env.DB, 'push') || { subs: [] };
  const sub = { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } };
  const subs = [...push.subs.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-MAX_DEVICES);
  await setState(env.DB, 'push', { ...push, subs, time: time || push.time || DEFAULT_TIME, site }).run();
  return null;
}
export async function unsubscribe(env, endpoint) {
  const push = await getState(env.DB, 'push');
  if (push) await setState(env.DB, 'push', { ...push, subs: push.subs.filter((s) => s.endpoint !== endpoint) }).run();
}

const NOTICES = {
  signin: { title: 'Your game plan needs a sign-in', body: 'Google asked for a new sign-in, so last night can’t be read. Open the dashboard on your computer to reconnect.' },
  nosleep: { title: 'No sleep data from last night yet', body: 'Open the Fitbit app to sync your tracker, then open your game plan.' },
};

// → true if any device got it
async function deliver(env, push, message, sentOn) {
  const results = await Promise.all(push.subs.map((s) => send(env, s, push.site, { ...message, url: './plan.html' })));
  const sent = results.includes('sent');
  const subs = push.subs.filter((_, i) => results[i] !== 'gone');
  if (sent || subs.length !== push.subs.length) {
    await setState(env.DB, 'push', { ...push, subs, ...(sent && sentOn && { sentOn }) }).run();
  }
  return sent;
}

export async function sendTest(env, endpoint, date) {
  const push = await getState(env.DB, 'push');
  const subs = (push?.subs || []).filter((s) => s.endpoint === endpoint);
  if (!subs.length) return false;
  const plan = await loadPlan(env.DB, date);
  const message = plan.ready ? planMessage(plan) : { title: 'Notifications work', body: 'Your game plan will arrive here each morning.' };
  return await send(env, subs[0], push.site, { ...message, url: './plan.html' }) === 'sent';
}

// Every 15 minutes, before the regular sync: around the chosen time, either
// fetch last night or send the plan, never both in one run (see tick() in
// sync.js). → true if this run was used
export async function planTick(env, now = Date.now()) {
  const db = env.DB;
  const [push, conn] = await Promise.all([getState(db, 'push'), getState(db, 'connection')]);
  if (!push?.subs.length || !conn) return false;
  const today = localToday(conn.timeZone, now);
  const late = localMinutes(conn.timeZone, now) - minutes(push.time);
  if (push.sentOn === today || late < -15 || late > GIVE_UP + 60) return false;

  const st = await getState(db, 'status') || {};
  if (st.state === 'needs_signin') {
    if (late < 0) return false;
    await deliver(env, push, NOTICES.signin, today);
    return true;
  }
  if (late >= 0) {
    const plan = await loadPlan(db, today);
    const fresh = now - (st.lastTryAt || 0) < FRESH_MS;
    const hrv = plan.ready && plan.signals.some((s) => s.id === 'hrv' && s.value !== '—');
    if (plan.ready && (plan.feel === 'sick' || (fresh && (hrv || late >= HRV_WAIT)))) {
      await deliver(env, push, planMessage(plan), today);
      return true;
    }
    if (late >= GIVE_UP) {
      await deliver(env, push, NOTICES.nosleep, today);
      return true;
    }
  }
  await syncRecent(env);
  return true;
}
