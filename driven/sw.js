/* Driven service worker — installability + offline app shell.
   Network-first for the page so updates always flow when online;
   cache-first for icons/manifest. Mirrors /sw.js at repo root. */
const CACHE = 'driven-v51';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-driven.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url; try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  const isDoc = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('index.html');
  // The track map's list (/map/tracks.json) changes as tracks are added: network first, cached copy offline.
  if (url.pathname.endsWith('/map/tracks.json')) {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; }).catch(() => caches.match(req)));
    return;
  }
  if (isDoc) {
    e.respondWith(
      // cache: 'no-cache' asks the server every time (GitHub Pages lets browsers reuse a page for 10 minutes)
      // (a Request built from the page request keeps its redirect handling, so /driven → /driven/ still works).
      fetch(new Request(req, { cache: 'no-cache' })).then(r => { if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); } return r; })
                .catch(() => caches.match('./index.html').then(m => m || caches.match('./')))
    );
  } else {
    e.respondWith(
      caches.match(req).then(m => m || fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; }))
    );
  }
});

// Cheer alerts (2026-12-04): functions/lib/cheerPush.js sends {title, body, url, tag}.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  if (d.data && !d.title) d = Object.assign({}, d.notification || {}, d.data);
  e.waitUntil(self.registration.showNotification(d.title || 'New cheer on Driven!', {
    body: d.body || 'Open Driven to see your cheers.',
    icon: 'icon-driven.png', badge: 'icon-driven.png',
    tag: d.tag || 'cheer', renotify: true,
    data: { url: d.url || './?from=push' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) { open.focus(); return open.navigate ? open.navigate(url).catch(() => {}) : null; }
    return self.clients.openWindow(url);
  }));
});
