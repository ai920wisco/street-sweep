// Lets the app open without signal. Network first, so updates show up right away.
const C = 'sweep-2';
const FILES = ['./', 'style.css', 'vendor/leaflet.js', 'vendor/leaflet.css', 'data/areas.json', 'data/green-bay.json', 'manifest.webmanifest', 'icon.svg',
  'js/app.js', 'js/util.js', 'js/streets.js', 'js/parcels.js', 'js/media.js', 'js/photos.js', 'js/export.js', 'js/skip.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
