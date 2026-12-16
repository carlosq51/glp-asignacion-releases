// La primera versión web (solo Lista Diaria) instalaba aquí un service worker
// con caché propia. La app completa no lo usa: este reemplazo borra esa caché,
// se da de baja y recarga la página para que cargue la app nueva.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('lista-diaria')) await caches.delete(k);
    }
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
  })());
});
