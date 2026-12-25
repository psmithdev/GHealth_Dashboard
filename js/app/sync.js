import { $, store } from './util.js';
import { CFG_KEY, TOK_KEY, SYNC_KEY } from './constants.js';

// Automatic sync: a small server beside this page (worker/) saves the data to
// private storage on a schedule. Where there is no server (GitHub Pages, a
// local copy), /api/status isn't there and the button stays hidden.
let current = null;
let resent = false;

async function call(path, body) {
  const r = await fetch(path, {
    redirect: 'manual', // an expired Cloudflare login answers with a redirect
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (r.type === 'opaqueredirect') throw new Error('Your login has expired. Reload the page.');
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error((j && j.error) || `HTTP ${r.status}`);
  return j;
}

const when = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function describe(s) {
  if (s.state === 'off') return 'Save your data to your private storage every day, without opening this page.';
  if (s.state === 'needs_signin') return 'Google needs you to sign in again. Until then, new days aren’t being saved.';
  const last = s.lastSyncAt ? `Last saved ${when(s.lastSyncAt)}.` : 'Nothing saved yet.';
  return s.state === 'retrying' ? `${last} The latest try failed, and it will try again by itself.` : `On. ${last}`;
}
function note(s) {
  if (s.state === 'off') return 'This stores a Google sign-in key, encrypted, in your Cloudflare account.';
  // Google ends sign-ins after 7 days while the app is in Testing mode
  if (s.state === 'needs_signin' && Date.now() - s.connectedAt < 9 * 86400000) {
    return 'If this happens every week, set the app to “In production” on Google’s OAuth consent screen.';
  }
  const parts = [];
  if (s.history) parts.push(s.history.done ? `History saved back to ${day(s.history.from)}.` : `Filling in history: back to ${day(s.history.savedBackTo)} so far.`);
  if (s.problems.length) parts.push(`Couldn’t read: ${s.problems.join('; ')}.`);
  return parts.join(' ');
}

function render(s) {
  current = s;
  const on = s.state !== 'off';
  if (on) store.set(SYNC_KEY, true); else store.del(SYNC_KEY);
  $('#sync-menu').classList.remove('hidden');
  $('#btn-sync').textContent = s.state === 'needs_signin' ? 'Auto-sync: sign in' : `Auto-sync: ${on ? 'on' : 'off'}`;
  $('#btn-sync').classList.toggle('needs-you', s.state === 'needs_signin');
  $('#sync-text').textContent = describe(s);
  $('#sync-note').textContent = note(s);
  $('#sync-main').textContent = !on ? 'Turn on' : s.state === 'needs_signin' ? 'Reconnect' : 'Sync now';
  $('#sync-off').classList.toggle('hidden', !on);
  $('#sync-erase').classList.toggle('hidden', !on);
}

function connect() {
  const cfg = store.get(CFG_KEY), tok = store.get(TOK_KEY);
  if (!cfg || !tok || !tok.refresh_token) throw new Error('Sign in to Google on this page first.');
  return call('./api/sync/connect', {
    clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: tok.refresh_token,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}

export async function refreshSync() {
  try {
    let s = await call('./api/status');
    // Signing in here again is all it takes to revive an expired connection
    if (s.state === 'needs_signin' && !resent) {
      resent = true;
      s = await connect().catch(() => s);
    }
    render(s);
  } catch { /* no server here, or its login expired: the dashboard works without it */ }
}

export function initSync() {
  const setOpen = (open) => {
    $('#sync-pop').classList.toggle('hidden', !open);
    $('#btn-sync').setAttribute('aria-expanded', String(open));
  };
  const act = async (label, fn) => {
    const buttons = ['#sync-main', '#sync-off', '#sync-erase'].map($);
    for (const b of buttons) b.disabled = true;
    $('#sync-text').textContent = label;
    $('#sync-note').textContent = '';
    try { render(await fn()); } catch (e) {
      if (current) render(current);
      $('#sync-note').textContent = String(e.message || e);
    } finally { for (const b of buttons) b.disabled = false; }
  };
  $('#btn-sync').addEventListener('click', () => setOpen($('#sync-pop').classList.contains('hidden')));
  $('#sync-main').addEventListener('click', () => act(
    current.state === 'off' ? 'Turning on and saving the last 10 days…' : 'Saving the last 10 days…',
    async () => (current.state === 'off' || current.state === 'needs_signin' ? connect() : call('./api/sync/run', {})),
  ));
  $('#sync-off').addEventListener('click', () => act('Turning off…', () => call('./api/sync/disconnect', {})));
  $('#sync-erase').addEventListener('click', () => {
    if (!confirm('Turn off sync and erase everything it saved? Check-ins, labs and imports are kept.')) return;
    act('Erasing…', () => call('./api/sync/disconnect', { erase: true }));
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') setOpen(false); });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('#sync-menu')) setOpen(false); });
}
