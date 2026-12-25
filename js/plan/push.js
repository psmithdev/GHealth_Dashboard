// The morning notification switch for this device.
import { $ } from '../app/util.js';
import { call } from './api.js';

const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (buf, key) => !!buf && String(new Uint8Array(buf)) === String(key);

export async function initPush({ publicKey, time }, today) {
  $('#gp-push').classList.remove('hidden');
  const text = (s) => { $('#push-text').textContent = s; };
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    text(ios
      ? 'On iPhone this works from the Home Screen. In Safari tap Share, then Add to Home Screen, and open Game plan from there.'
      : 'This browser can’t show notifications. Open this page on your phone.');
    return;
  }
  const key = bytes(publicKey);
  let sub = null;
  try {
    const reg = await navigator.serviceWorker.register('./plan-sw.js');
    sub = await reg.pushManager.getSubscription();
    if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
    if (sub) await save(); // the server may have dropped it
  } catch {
    text('Notifications couldn’t be set up. Reload the page to try again.');
    return;
  }
  $('#push-time').value = time;
  $('#push-controls').classList.remove('hidden');
  render();

  function save(at) { return call('./api/push/subscribe', 'POST', { subscription: sub.toJSON(), ...(at && { time: at }) }); }
  function render() {
    text(sub ? 'On for this device. It arrives at this time, or once last night’s sleep is in.'
      : 'Get the day’s call, workout and bedtime on this phone. It shows on your lock screen.');
    $('#push-on').classList.toggle('hidden', !!sub);
    $('#push-test').classList.toggle('hidden', !sub);
    $('#push-off').classList.toggle('hidden', !sub);
  }
  async function act(fn) {
    const controls = $('#push-controls').querySelectorAll('button, input');
    for (const c of controls) c.disabled = true;
    $('#push-status').textContent = '';
    try { $('#push-status').textContent = await fn(); } catch (e) { $('#push-status').textContent = e.message; }
    for (const c of controls) c.disabled = false;
    render();
  }

  $('#push-on').addEventListener('click', () => act(async () => {
    // asked first, straight from the tap: Safari requires it
    if (await Notification.requestPermission() !== 'granted') {
      throw new Error('Notifications are blocked. Allow them for this site in your phone’s settings.');
    }
    const reg = await navigator.serviceWorker.ready;
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    try { await save($('#push-time').value); } catch (e) {
      await sub.unsubscribe();
      sub = null;
      throw e;
    }
    return 'On. Send a test to check it.';
  }));
  $('#push-off').addEventListener('click', () => act(async () => {
    await call('./api/push/unsubscribe', 'POST', { endpoint: sub.endpoint });
    await sub.unsubscribe();
    sub = null;
    return 'Off.';
  }));
  $('#push-test').addEventListener('click', () => act(async () => {
    await call('./api/push/test', 'POST', { endpoint: sub.endpoint, date: today() });
    return 'Sent. It should appear in a few seconds.';
  }));
  $('#push-time').addEventListener('change', () => { if (sub && $('#push-time').value) act(async () => { await save($('#push-time').value); return 'Time saved.'; }); });
}
