/**
 * «Δες το μέσα»: η εφαρμογή κάτω από το /demo, με έναν φανταστικό αθλητή και χωρίς λογαριασμό.
 * Έχει δική της βάση και τη μνήμη που στήνει το public/demo-init.js. Κάθε άνοιγμα ξεκινά από
 * την αρχή, ώστε κανείς να μην κρατά εκεί τις προπονήσεις του αντί να φτιάξει λογαριασμό.
 */
export const IS_DEMO =
  typeof location !== 'undefined' && /^\/demo(\/|$)/.test(location.pathname);

/** Σελίδες που έχουν νόημα μόνο με αληθινό λογαριασμό. */
const NEEDS_ACCOUNT = /^\/(settings\/account|plans|admin|feedback|code\/.+|i\/.+|withdraw)\/?$/;

export const needsAccount = (pathname: string): boolean => NEEDS_ACCOUNT.test(pathname);
