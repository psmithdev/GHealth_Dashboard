// Shows the morning notification. It keeps no data and doesn't touch page loads.
self.addEventListener('push', (ev) => {
  let m = {};
  try { m = ev.data.json(); } catch { /* still show something: Safari requires it */ }
  ev.waitUntil(self.registration.showNotification(m.title || 'Your game plan is ready', {
    body: m.body || 'Open it to see today’s plan.',
    icon: './plan-icon.png', tag: 'game-plan', data: { url: m.url || './plan.html' },
  }));
});
self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  const url = new URL(ev.notification.data.url, self.registration.scope).href;
  ev.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => {
    const tab = open.find((c) => c.url.split(/[?#]/)[0] === url);
    return tab ? tab.focus() : self.clients.openWindow(url);
  }));
});
