export const CONTACT = 'contact@axonos.dev';

/**
 * Έτοιμο email με ό,τι χρειάζεται για να βρεθεί ένα σφάλμα: μήνυμα, σελίδα, έκδοση, browser.
 * Τίποτα δεν φεύγει αν δεν το στείλει ο ίδιος, και τίποτα από τα δεδομένα του δεν είναι μέσα.
 */
export function reportLink(error: Error): string {
  const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  const lines = [
    error.message,
    '',
    `Page: ${location.pathname}`,
    `Version: ${entry?.split('/').pop() ?? '-'}`,
    `Browser: ${navigator.userAgent}`,
    '',
    ...(error.stack ?? '').split('\n').slice(0, 6),
  ];
  const body = `\n\n—\n${lines.join('\n')}`.slice(0, 1500);
  return `mailto:${CONTACT}?subject=${encodeURIComponent('[Anabasis] Error')}&body=${encodeURIComponent(body)}`;
}
