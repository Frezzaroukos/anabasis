export interface ParentRoute {
  to: string;
  labelKey: string;
}

/**
 * Ο «από πάνω» προορισμός μιας διαδρομής — ΜΟΝΟ για deep links.
 *
 * Όταν κάποιος ανοίγει απευθείας ένα link (κοινοποίηση, PWA shortcut, restore
 * καρτέλας) το ιστορικό είναι άδειο: το `navigate(-1)` δεν έχει πού να πάει και
 * το κουμπί «πίσω» θα ήταν νεκρό. Τότε πέφτουμε σε αυτόν τον χάρτη.
 *
 * Όταν ΥΠΑΡΧΕΙ ιστορικό χρησιμοποιούμε πάντα το πραγματικό `navigate(-1)` με
 * γενική ετικέτα: το να γράφαμε «← Ιστορικό» ενώ η προηγούμενη σελίδα ήταν άλλη
 * θα ήταν ψέμα.
 */
const PARENTS: { match: RegExp; parent: ParentRoute }[] = [
  { match: /^\/settings$/, parent: { to: '/me', labelKey: 'nav.profile' } },
  { match: /^\/settings\/.+/, parent: { to: '/settings', labelKey: 'nav.settings' } },
  { match: /^\/u\/.+/, parent: { to: '/friends', labelKey: 'nav.friends' } },
  { match: /^\/exercises$/, parent: { to: '/progress', labelKey: 'nav.progress' } },
  { match: /^\/exercises\/.+/, parent: { to: '/exercises', labelKey: 'exercises.title' } },
  { match: /^\/skills\/.+/, parent: { to: '/skills', labelKey: 'skills.title' } },
  { match: /^\/history\/.+/, parent: { to: '/history', labelKey: 'history.title' } },
  { match: /^\/programs\/.+/, parent: { to: '/programs', labelKey: 'nav.programs' } },
  { match: /^\/admin$/, parent: { to: '/settings', labelKey: 'nav.settings' } },
  // Προσβάσιμα μόνο από το hub των Ρυθμίσεων — εκεί ανήκει και το «πίσω».
  { match: /^\/import$/, parent: { to: '/settings', labelKey: 'nav.settings' } },
  { match: /^\/(activities|help|guide|whats-new|feedback)$/, parent: { to: '/settings', labelKey: 'nav.settings' } },
  { match: /^\/legal\/.+/, parent: { to: '/settings/about', labelKey: 'settings.about' } },
  { match: /^\/(plans|withdraw)$/, parent: { to: '/settings/account', labelKey: 'account.title' } },
];

export function parentRouteOf(pathname: string): ParentRoute | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return PARENTS.find((p) => p.match.test(path))?.parent ?? null;
}
