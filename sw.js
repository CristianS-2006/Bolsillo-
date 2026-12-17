const V = 'nb-v3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const same = u.origin === self.location.origin;
  const lib = (u.hostname === 'www.gstatic.com' && u.pathname.includes('firebasejs')) || u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (!same && !lib) return;
  if (lib) {
    e.respondWith(caches.open(V).then(async (c) => (await c.match(r)) || fetch(r).then((x) => { c.put(r, x.clone()); return x; })));
  } else {
    e.respondWith(fetch(r).then((x) => { const y = x.clone(); caches.open(V).then((c) => c.put(r, y)); return x; }).catch(() => caches.match(r)));
  }
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch (_) { try { d = { body: e.data.text() }; } catch (__) {} }
  e.waitUntil(self.registration.showNotification(d.title || 'Nuestro Bolsillo', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || undefined,
    renotify: !!d.tag, vibrate: [120, 60, 120], data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((l) => {
    for (const c of l) if ('focus' in c) return c.focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || './');
  }));
});
