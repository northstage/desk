// desk service worker: shows a push as a notification. The message carries only counts, never item text.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { /* plain text or empty */ }
  const n = Number(d.n) || 1, total = Number(d.total) || n;
  const rep = Number(d.replies) || 0;
  const body = rep ? (rep === 1 ? '1 new reply' : `${rep} new replies`) : d.test ? 'Notifications work on this device.' : total > n ? `${n} new, ${total} need you` : n === 1 ? '1 item needs you' : `${n} items need you`;
  e.waitUntil(Promise.all([
    self.registration.showNotification('desk', { body, tag: d.test ? 'desk-test' : rep ? 'desk-replies' : 'desk-needs', renotify: true, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: '/' } }),
    self.navigator.setAppBadge ? self.navigator.setAppBadge(total).catch(() => {}) : null,
  ]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { const c = cs.find((x) => 'focus' in x); return c ? c.focus() : self.clients.openWindow('/'); }));
});
