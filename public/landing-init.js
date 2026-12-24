// Πριν ζωγραφιστεί το landing. Όποιος έχει συνδεθεί (στη ρίζα) ή άνοιξε την
// εγκατεστημένη εφαρμογή πάει κατευθείαν μέσα· οι υπόλοιποι βλέπουν τη γλώσσα
// που διάλεξαν, και με αυτήν ανοίγει μετά και η σύνδεση. Το θέμα είναι της εφαρμογής,
// και μέχρι να διαλέξει κάποιος, της συσκευής του.
try {
  var theme = localStorage.getItem('anabasis.theme');
  var night =
    theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', night);
  var page = document.documentElement.lang;
  var chosen = localStorage.getItem('sa.lang');
  var signedIn = localStorage.getItem('anabasis.auth');
  var installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (installed || (signedIn && location.pathname === '/')) location.replace('/home');
  else if (location.pathname !== '/') signedIn || localStorage.setItem('sa.lang', page);
  else if ((chosen === 'en' || chosen === 'el') && chosen !== page) location.replace('/' + chosen + '/');
} catch (_) {}
