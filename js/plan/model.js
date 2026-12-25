// The morning call: push, go easy or recover. Pure functions, used by the
// Worker (page and phone notification) and by the page's demo.
//
// The idea comes from HRV-guided training studies: compare last night with your
// own normal range, and train hard only when you're inside it. The cut-offs are
// practical choices, not medical limits.
export const HISTORY_DAYS = 60; // what "your normal" is made of
export const MIN_NIGHTS = 14; // fewer than this isn't a normal yet
export const METRICS = ['hrv_ms', 'resting_hr_bpm', 'sleep_asleep_min', 'sleep_awake_min',
  'active_zone_min', 'hr_zone_vigorous_min', 'hr_zone_peak_min'];
export const FEELS = ['good', 'tired', 'sick'];
const LEVELS = ['push', 'easy', 'recover'];
const TITLES = { push: 'Push today', easy: 'Go easy today', recover: 'Recover today' };
const WEEKLY_ZONE_MIN = 150;

export const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const has = (v) => v != null && Number.isFinite(v);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => {
  const s = [...a].sort((x, y) => x - y), i = s.length >> 1;
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
};
export const hours = (min) => `${Math.floor(Math.round(min) / 60)}h ${Math.round(min) % 60}m`;
export const clock = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440, h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const isStrength = (w) => /strength|weight|lift|crossfit/i.test(w.name || '');

// ---------- signals: off 0 = normal, 1 = off, 2 = far off, null = unknown ----------
function sleepSignal(date, day) {
  const v = day(date).sleep_asleep_min;
  const week = [0, 1, 2, 3, 4, 5, 6].map((n) => day(shiftDay(date, -n)).sleep_asleep_min).filter(has);
  const avg = week.length >= 4 ? mean(week) : null;
  const short = v < 360, debt = v < 420 && has(avg) && avg < 390;
  return {
    id: 'sleep', name: 'Sleep', value: hours(v), off: v < 300 ? 2 : short || debt ? 1 : 0,
    note: short ? 'under 6 hours' : debt ? `your week is averaging ${hours(avg)}` : 'enough to train on',
    brief: short ? 'short sleep' : debt ? 'a short week of sleep' : null, avg,
  };
}

function hrvSignal(date, day) {
  const s = { id: 'hrv', name: 'HRV', value: '—', off: null, note: 'no reading from last night', brief: null };
  const v = day(date).hrv_ms;
  if (!(v > 0)) return s;
  s.value = `${Math.round(v)} ms`;
  const past = [];
  for (let n = 1; n <= HISTORY_DAYS; n++) { const x = day(shiftDay(date, -n)).hrv_ms; if (x > 0) past.push(Math.log(x)); }
  if (past.length < MIN_NIGHTS) return { ...s, note: `learning your normal, ${past.length} of ${MIN_NIGHTS} nights` };
  const m = mean(past), spread = Math.max(sd(past), 0.05); // a very even history mustn't make 1 ms look like a drop
  const week = [0, 1, 2, 3, 4, 5, 6].map((n) => day(shiftDay(date, -n)).hrv_ms).filter((x) => x > 0).map(Math.log);
  const z = (Math.log(v) - m) / spread;
  const weekLow = week.length >= 4 && mean(week) < m - spread / 2;
  const usual = `usual ${Math.round(Math.exp(m - spread))}–${Math.round(Math.exp(m + spread))}`;
  if (z <= -1) return { ...s, off: z <= -2 ? 2 : 1, note: `${z <= -2 ? 'far below' : 'below'} your ${usual}`, brief: 'low HRV' };
  if (weekLow) return { ...s, off: 1, note: 'last night was OK, but your 7-day average is low', brief: 'HRV low this week' };
  return { ...s, off: 0, note: usual };
}

function hrSignal(date, day) {
  const s = { id: 'rhr', name: 'Resting heart rate', value: '—', off: null, note: 'no reading yet today', brief: null };
  const v = day(date).resting_hr_bpm;
  if (!(v > 0)) return s;
  s.value = `${Math.round(v)} bpm`;
  const past = [];
  for (let n = 1; n <= HISTORY_DAYS; n++) { const x = day(shiftDay(date, -n)).resting_hr_bpm; if (x > 0) past.push(x); }
  if (past.length < MIN_NIGHTS) return { ...s, note: `learning your normal, ${past.length} of ${MIN_NIGHTS} nights` };
  const m = mean(past), spread = sd(past), up = v - m;
  const off = up >= Math.max(6, 2 * spread) ? 2 : up >= Math.max(3, spread) ? 1 : 0;
  const lasting = [0, 1, 2].every((n) => day(shiftDay(date, -n)).resting_hr_bpm >= m + 10);
  return { ...s, off, lasting, note: off ? `${Math.round(up)} above your usual ${Math.round(m)}` : `usual ${Math.round(m)}`, brief: off ? 'raised resting heart rate' : null };
}

// ---------- what to do ----------
function training(date, day, workouts, gymDays) {
  const strength = new Set([...gymDays, ...workouts.filter((w) => isStrength(w) && w.durSec >= 20 * 60).map((w) => w.date)]);
  const last = [1, 2, 3, 4, 5, 6, 7].map((n) => shiftDay(date, -n));
  const hard = (d) => strength.has(d) || day(d).active_zone_min >= 60
    || (day(d).hr_zone_vigorous_min || 0) + (day(d).hr_zone_peak_min || 0) >= 20;
  return {
    strengthYesterday: strength.has(last[0]),
    strengthDays: last.filter((d) => strength.has(d)).length,
    zoneMin: Math.round(last.reduce((s, d) => s + (day(d).active_zone_min || 0), 0)),
    threeHard: last.slice(0, 3).every(hard),
  };
}

function workoutFor(level, t, feel) {
  if (feel === 'sick') {
    return { title: 'Rest', time: null, steps: ['No workout today.', 'Skip the sauna until you feel better.', 'If you’re hurt or getting worse, contact a doctor.'] };
  }
  if (level === 'recover') {
    return { title: 'Easy walk and stretching', time: '20–30 min', steps: ['Walk slowly enough to chat the whole way.', 'Stretch for 5–10 minutes.', 'No lifting or hard cardio. Keep any sauna short and drink water.'] };
  }
  if (level === 'easy') {
    return { title: 'Easy cardio', time: '30–40 min', steps: ['Bike, incline walk or easy jog.', 'Keep to a pace where you can speak in full sentences.', 'Rather lift? Do half your usual sets and stop well before they get hard.'] };
  }
  if (!t.strengthYesterday && t.strengthDays < 3) {
    return { title: 'Full-body strength', time: '45–60 min', steps: ['Warm up for 5–10 minutes.', 'Squat or leg press, a press, a row, and a deadlift or hip hinge.', '3 sets of 6–10 each. Stop with 1–2 good reps left.'] };
  }
  // hard intervals only on top of some regular cardio
  if (t.zoneMin >= 75) {
    return { title: 'Cardio intervals', time: '40 min', steps: ['Easy for 10 minutes.', '4 rounds: 4 minutes hard, then 3 minutes easy.', 'Easy for 5 minutes to finish.'] };
  }
  return { title: 'Brisk cardio', time: '30–40 min', steps: ['Easy for 5 minutes.', '20–30 minutes at a pace where you can only say a few words at a time.', 'Easy for 5 minutes to finish.'] };
}

// Counted from 6 PM so that times either side of midnight sort in order.
const fromSix = (m) => (((m - 1080) % 1440) + 1440) % 1440;
const isWeekend = (iso) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

function bedtimeFor(date, level, nights, day, avgSleep) {
  if (nights.length < 5) return null;
  const tomorrow = shiftDay(date, 1);
  const alike = nights.filter((n) => isWeekend(n.date) === isWeekend(tomorrow));
  const wake = median((alike.length >= 3 ? alike : nights).map((n) => fromSix(n.wakeMin)));
  const usual = median(nights.map((n) => fromSix(n.bedMin)));
  const awake = nights.map((n) => day(n.date).sleep_awake_min).filter(has);
  const needsMore = level !== 'push' || (has(avgSleep) && avgSleep < 420);
  const asleep = needsMore ? 480 : 450;
  const ideal = wake - asleep - Math.min(Math.max(awake.length ? median(awake) : 30, 15), 60);
  // never later than usual, and at most an hour earlier: bigger jumps rarely stick
  const bed = Math.round(Math.min(usual, Math.max(ideal, usual - 60)) / 15) * 15;
  const early = Math.round((usual - bed) / 5) * 5;
  return {
    min: (bed + 1080) % 1440, text: clock(bed + 1080), wake: clock(Math.round(wake / 5) * 5 + 1080),
    note: early >= 10 ? `About ${early} minutes earlier than usual.` : 'Your usual time works.',
  };
}

// date: the local day. metrics: [{date, metric, value}]. nights: [{date, bedMin,
// wakeMin}] in local clock minutes. workouts: [{date, name, durSec}].
// gymDays: dates ticked "Gym" in the check-in. feel: one of FEELS, or null.
export function buildPlan({ date, metrics, nights = [], workouts = [], gymDays = [], feel = null }) {
  const byDay = new Map();
  for (const r of metrics) {
    if (!byDay.has(r.date)) byDay.set(r.date, {});
    byDay.get(r.date)[r.metric] = r.value;
  }
  const day = (d) => byDay.get(d) || {};
  if (!has(day(date).sleep_asleep_min) && feel !== 'sick') return { date, ready: false, feel };

  const signals = has(day(date).sleep_asleep_min) ? [sleepSignal(date, day), hrvSignal(date, day), hrSignal(date, day)] : [];
  const t = training(date, day, workouts, gymDays);
  const [sleep, hrv, rhr] = signals;
  const points = signals.reduce((s, x) => s + (x.off || 0), 0); // two off, or one far off: recover
  let level = Math.min(points, 2);
  const briefs = signals.filter((s) => s.off).map((s) => s.brief);
  let why = briefs.length ? null : 'Your sleep and recovery look normal.';
  if (level === 0 && hrv && hrv.off == null) {
    level = 1; // never call for a hard day without knowing recovery
    why = hrv.value === '—' ? 'There’s no HRV from last night, so this plays it safe.' : 'It’s still learning your normal, so this plays it safe.';
  } else if (level === 0 && t.threeHard) {
    level = 1;
    why = 'You’ve had three hard days in a row, so take an easier one.';
  }
  if (briefs.length) {
    const list = briefs.length > 1 ? `${briefs.slice(0, -1).join(', ')} and ${briefs.at(-1)}` : briefs[0];
    why = `${list[0].toUpperCase()}${list.slice(1)}.`;
  }
  if (feel === 'sick') { level = 2; why = 'You said you’re sick or hurt.'; }
  if (feel === 'tired' && level < 2) {
    // together with a real signal that's two; playing it safe isn't a signal
    why = points || level === 0 ? `You said you’re worn out. ${why}` : 'You said you’re worn out.';
    level = points ? 2 : 1;
  }

  const name = LEVELS[level];
  return {
    date, ready: true, feel, level: name, title: TITLES[name], why,
    signals: signals.map(({ id, name: label, value, note, off }) => ({ id, name: label, value, note, off })),
    workout: workoutFor(name, t, feel),
    week: { zoneMin: t.zoneMin, zoneGoal: WEEKLY_ZONE_MIN, strengthDays: t.strengthDays },
    bedtime: bedtimeFor(date, name, nights.filter((n) => n.date <= date), day, sleep && sleep.avg),
    warning: rhr && rhr.lasting ? 'Your resting heart rate has been at least 10 above usual for three days. If you feel unwell or it stays up, contact a doctor.' : null,
  };
}

// The phone notification: the whole plan in two short lines, no numbers from
// the body, since it shows on a lock screen.
export function planMessage(plan) {
  const w = plan.workout;
  return {
    title: plan.title,
    body: `${plan.why} ${w.title}${w.time ? `, ${w.time}` : ''}.${plan.bedtime ? ` Bed by ${plan.bedtime.text}.` : ''}`,
  };
}
