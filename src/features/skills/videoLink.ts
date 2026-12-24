/**
 * Η διεύθυνση ενός βίντεο ως σύνδεσμος, ή null. Τη γράφει κάποιος με το χέρι ή έρχεται
 * μέσα σε αρχείο, και ένα `javascript:` θα έτρεχε ως κώδικας της εφαρμογής.
 */
export function videoLink(address: string | null): string | null {
  const text = address?.trim();
  if (!text) return null;
  try {
    const { protocol, href } = new URL(text.includes(':') ? text : `https://${text}`);
    return protocol === 'https:' || protocol === 'http:' ? href : null;
  } catch {
    return null;
  }
}
