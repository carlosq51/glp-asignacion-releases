// Red primero (así llegan las actualizaciones); sin señal, la copia guardada.
// Solo maneja archivos de esta página: las llamadas al Apps Script van directo.
const CACHE = 'lista-diaria-v1';
const ARCHIVOS = ['./', 'index.html', 'app.js', 'manifest.json', 'icon.png',
  'audio/segundo_1.m4a', 'audio/segundo_2.m4a', 'audio/segundo_3.m4a'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
