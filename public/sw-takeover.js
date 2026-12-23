// Οι εκδόσεις ως τις 23/12/2026 δεν ξέρουν να δώσουν τη θέση τους, άρα την παίρνει ο
// νέος worker μόνος του. Τις αναγνωρίζουμε από ένα αρχείο που δεν υπάρχει πια.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .match('/registerSW.js', { ignoreSearch: true })
      .then((old) => old && self.skipWaiting()),
  );
});
