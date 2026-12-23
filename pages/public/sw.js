// Ο παλιός service worker κρατούσε εδώ ολόκληρη την εφαρμογή. Αυτός παίρνει τη
// θέση του, αδειάζει το δικό του cache και φεύγει, για να φανεί η νέα σελίδα.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const own = (await caches.keys()).filter((name) => name.includes(self.registration.scope));
      await Promise.all(own.map((name) => caches.delete(name)));
      await self.registration.unregister();
      for (const page of await self.clients.matchAll({ type: 'window' })) page.navigate?.(page.url);
    })(),
  );
});
