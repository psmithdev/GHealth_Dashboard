import { $, isoDate, parseIso } from '../app/util.js';
import { THEME_KEY } from '../app/constants.js';
import { demoApi } from './demo.js';
import { initPush } from './push.js';
import { call } from './api.js';

const demo = new URLSearchParams(location.search).get('demo');
let date = isoDate(new Date());
let feelAt = 0;

const siteApi = {
  load: () => call(`./api/plan?date=${date}`),
  saveFeel(feel) {
    feelAt = Math.max(Date.now(), feelAt + 1);
    return call(`./api/records/feel/${date}`, 'PUT', { date, updatedAt: feelAt, data: { feel } });
  },
};
let api = demo ? demoApi(demo, date) : siteApi;

// h('p', 'gp-note', 'text', node): text is always set as text, never as HTML
function h(tag, cls, ...kids) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.append(...kids.filter((k) => k != null));
  return el;
}
function error(msg) {
  $('#gp-error').textContent = msg || '';
  $('#gp-error').classList.toggle('hidden', !msg);
}
const card = (title, ...kids) => h('section', 'gp-card', h('h2', null, title), ...kids);

function renderPlan(p) {
  $('#gp-plan').replaceChildren(
    h('section', `gp-call ${p.level}`, h('h1', null, p.title), h('p', null, p.why),
      p.warning && h('p', 'gp-warning', p.warning)),
    card('Workout',
      h('div', 'gp-head', h('span', 'gp-big', p.workout.title), p.workout.time && h('span', 'gp-note', p.workout.time)),
      h('ul', null, ...p.workout.steps.map((s) => h('li', null, s)))),
    card('Bedtime tonight', ...(p.bedtime
      ? [h('p', 'gp-big', `In bed by ${p.bedtime.text}`), h('p', 'gp-note', `${p.bedtime.note} Based on waking around ${p.bedtime.wake}.`)]
      : [h('p', 'gp-note', 'This needs five nights of sleep data to learn your usual times.')])),
  );
  const { zoneMin, zoneGoal, strengthDays } = p.week;
  $('#gp-more').replaceChildren(
    ...(p.signals.length ? [card('Why this call', h('ul', 'gp-signals', ...p.signals.map((s) => h('li', null,
      h('span', null, s.name), h('strong', s.off ? 'off' : null, s.value), h('span', 'gp-note', s.note[0].toUpperCase() + s.note.slice(1))))))] : []),
    card('Your last 7 days', h('p', null, `${zoneMin} active zone minutes (aim for ${zoneGoal}) and ${strengthDays} strength ${strengthDays === 1 ? 'day' : 'days'} (aim for 2 or more).`)),
  );
}

function renderWaiting(sync) {
  const [title, text] = {
    off: ['Turn on Auto-sync first', 'Your plan is built from your Fitbit data. On your computer, open the dashboard and choose Auto-sync, then Turn on.'],
    needs_signin: ['Google needs a sign-in', 'On your computer, open the dashboard and choose Auto-sync, then Reconnect.'],
  }[sync.state] || ['Last night isn’t in yet', 'Open the Fitbit app to sync your tracker, then come back here. It can take a few minutes.'];
  const again = h('button', 'primary-btn', 'Check again');
  again.addEventListener('click', () => load(true));
  $('#gp-plan').replaceChildren(h('section', 'gp-call', h('h1', null, title), h('p', null, text), h('div', 'gp-row', again)));
  $('#gp-more').replaceChildren();
}

function render({ plan, sync }) {
  $('#gp-date').textContent = parseIso(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
    + (demo ? ' · demo with made-up numbers' : '');
  if (plan.ready) renderPlan(plan); else renderWaiting(sync);
  $('#gp-plan').setAttribute('aria-busy', 'false');
  $('#gp-feel-box').classList.toggle('hidden', sync.state === 'off');
  $('#gp-feel').replaceChildren(...[['good', 'Good'], ['tired', 'Worn out'], ['sick', 'Sick or hurt']].map(([id, name]) => {
    const b = h('button', null, name);
    b.setAttribute('aria-pressed', String(plan.feel === id));
    b.addEventListener('click', async () => {
      for (const x of $('#gp-feel').children) x.disabled = true;
      try {
        await api.saveFeel(plan.feel === id ? null : id); // tap again to clear
        await load();
      } catch (e) {
        error(e.message);
        for (const x of $('#gp-feel').children) x.disabled = false;
      }
    });
    return b;
  }));
}

let loading = 0;
async function load(sync = false) {
  const mine = ++loading;
  try {
    let r = await api.load();
    const canSync = !demo && !['off', 'needs_signin'].includes(r.sync.state);
    if (!r.plan.ready && canSync && (sync || Date.now() - (r.sync.lastSyncAt || 0) > 5 * 60000)) {
      if (mine === loading) $('#gp-plan').replaceChildren(h('p', 'gp-loading', 'Fetching last night from Google…'));
      await call('./api/sync/run', 'POST', {});
      r = await api.load();
    }
    if (mine !== loading) return null;
    error('');
    render(r);
    return r;
  } catch (e) {
    if (mine === loading) {
      error(e.message);
      if ($('#gp-plan').getAttribute('aria-busy') === 'true') $('#gp-plan').replaceChildren();
    }
    return null;
  }
}

// Phones keep the page alive for days: refresh on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  date = isoDate(new Date());
  if (demo) api = demoApi(demo, date);
  load();
});

const theme = localStorage.getItem(THEME_KEY);
if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
load().then((r) => { if (r && r.push) initPush(r.push, () => date); });
