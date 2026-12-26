self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  const n = e.data?.json() ?? { title: 'Ghar Ki Baat', body: '', url: '/' };
  e.waitUntil(
    self.registration.showNotification(n.title, { body: n.body, tag: n.tag, icon: '/icon-192.png', data: { url: n.url } }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url ?? '/', self.location.origin).href;
  e.waitUntil(
    (async () => {
      const open = (await self.clients.matchAll({ type: 'window' }))[0];
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      open.postMessage({ go: url });
    })(),
  );
});
