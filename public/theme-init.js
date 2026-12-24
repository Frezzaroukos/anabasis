// Πριν ζωγραφιστεί οτιδήποτε: το θέμα και το χρώμα του σήματος. Ίδιοι κανόνες με το
// settleTheme του src/lib/theme.ts.
try {
  var known = localStorage.getItem('anabasis.auth') || localStorage.getItem('anabasis.onboarded');
  var theme = localStorage.getItem('anabasis.theme') || (known ? 'light' : 'auto');
  var dark =
    theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  var route = localStorage.getItem('anabasis.boot');
  document.documentElement.classList.toggle('dark', dark);
  if (route) document.documentElement.style.setProperty('--route', route);
} catch (_) {}
