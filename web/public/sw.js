/* nod service worker: install, activate, push, notificationclick */
const CACHE_NAME = 'nod-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(['/', '/index.html', '/icon.svg', '/manifest.webmanifest']).catch(() => {})
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'nod — Agent waiting',
    body: 'A decision needs your nod.',
    decisionId: '',
    tag: 'nod-decision',
    blocking: false,
  };

  if (event.data) {
    try {
      const data = event.data.json();
      payload = {
        title:
          data.title ||
          [data.host, data.repo].filter(Boolean).join(' · ') ||
          (data.blocking ? 'Blocking decision' : 'Agent waiting'),
        body: data.question || data.body || payload.body,
        decisionId: data.decisionId || data.id || '',
        tag: data.tag || (data.id ? `nod-${data.id}` : 'nod-decision'),
        blocking: Boolean(data.blocking),
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: payload.tag,
      requireInteraction: payload.blocking,
      data: {
        decisionId: payload.decisionId,
        url: payload.decisionId ? `/?decision=${encodeURIComponent(payload.decisionId)}` : '/',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || (data.decisionId ? `/?decision=${encodeURIComponent(data.decisionId)}` : '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
