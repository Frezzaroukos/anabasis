// Στο /demo η μνήμη του browser είναι ψεύτικη και ζει όσο η σελίδα (src/lib/demo.ts). Έτσι
// τίποτα από το παράδειγμα δεν μένει στη συσκευή, και όποιος είναι ήδη συνδεδεμένος δεν
// βλέπει τα δικά του να αλλάζουν.
(function () {
  if (!/^\/demo(\/|$)/.test(location.pathname)) return;
  var ID = '00000000-0000-4000-8000-000000000001';
  var items = new Map([['anabasis.theme', 'auto']]);
  // Η γλώσσα και η εμφάνιση που διάλεξε ο επισκέπτης έρχονται μαζί του.
  ['sa.lang', 'anabasis.theme', 'anabasis.accent', 'anabasis.accent.custom'].forEach(function (key) {
    try {
      var value = localStorage.getItem(key);
      if (value) items.set(key, value);
    } catch (_) {}
  });
  var greek = items.has('sa.lang') ? items.get('sa.lang') === 'el' : /^el/i.test(navigator.language);
  var account = {
    id: ID,
    email: 'demo@example.com',
    username: 'niki',
    display_name: greek ? 'Νίκη' : 'Nicky',
    avatar_url: null,
    friend_requests: 0,
    role: 'user',
    created_at: '2026-01-01T00:00:00.000Z',
    agreed_at: '2026-01-01T00:00:00.000Z',
    last_sync_at: null,
    auth_provider: 'email',
    password_set: false,
    plan: 'pro',
    plan_expires_at: null,
    plan_source: 'stripe',
    plan_active: true,
    has_billing: false,
    subscription: null,
    access: { allowed: true, level: 'lifetime', until: null },
  };
  items.set('anabasis.auth', JSON.stringify({ token: 'demo', account: account }));
  items.set('anabasis.activeProfile', ID);
  items.set('anabasis.onboarded', '1');
  items.set('anabasis.safety.ack', '1');
  // Τα τελευταία σκαλιά ανεβαίνουν μπροστά στα μάτια του.
  items.set('anabasis.ascent.seen', '890');
  var memory = {
    getItem: function (key) {
      return items.has(key) ? items.get(key) : null;
    },
    setItem: function (key, value) {
      items.set(key, String(value));
    },
    removeItem: function (key) {
      items.delete(key);
    },
    clear: function () {
      items.clear();
    },
    key: function (index) {
      return Array.from(items.keys())[index] || null;
    },
    get length() {
      return items.size;
    },
  };
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, value: memory });
  } catch (_) {}
  // Αν ο browser δεν το επιτρέπει, καλύτερα χωρίς παράδειγμα παρά πάνω στα δεδομένα κάποιου.
  if (window.localStorage !== memory) location.replace('/login');
})();
