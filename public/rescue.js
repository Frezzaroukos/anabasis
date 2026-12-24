// Για έκδοση που σκάει πριν ανοίξει. Τη διορθωμένη την κατεβάζει ο browser, αλλά περιμένει
// να της δώσει τη θέση του ο κώδικας της εφαρμογής (src/lib/pwa.ts), που δεν έτρεξε ποτέ.
(function () {
  var KEY = 'anabasis.rescued';
  var START_MS = 5000;
  var workers = navigator.serviceWorker;
  if (!workers) return;

  // Η οθόνη φόρτωσης φεύγει μόλις ζωγραφίσει το React. Από εκεί και πέρα δεν κάνουμε τίποτα.
  function neverStarted() {
    return document.getElementById('app-skeleton') !== null;
  }

  function takeOver(registration) {
    var waiting = registration.waiting;
    var last = Number(sessionStorage.getItem(KEY));
    if (!waiting || !neverStarted() || Date.now() - last < 60000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
    workers.addEventListener('controllerchange', function () {
      if (neverStarted()) location.reload();
    });
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  async function check() {
    if (!neverStarted() || !workers.controller) return;
    var registration = await workers.getRegistration();
    if (!registration) return;
    await registration.update().catch(function () {});
    if (registration.installing) {
      registration.installing.addEventListener('statechange', function () {
        takeOver(registration);
      });
    } else takeOver(registration);
  }
  function run() {
    check().catch(function () {});
  }

  addEventListener('load', function () {
    setTimeout(run, START_MS);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') setTimeout(run, START_MS);
  });
})();
