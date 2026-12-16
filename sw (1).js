const V = 'nb-v2';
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
