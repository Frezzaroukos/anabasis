/**
 * Ό,τι κρατά το localStorage για τον ΑΝΘΡΩΠΟ και όχι για τη συσκευή: μισοτελειωμένη
 * προπόνηση, διορθώσεις ονομάτων ασκήσεων, χρονόμετρα, αποδοχή ειδοποίησης
 * ασφαλείας. Στο logout φεύγουν μαζί με τα δεδομένα του.
 */
const DEVICE_KEYS = new Set([
  'anabasis.theme',
  'anabasis.accent',
  'anabasis.accent.custom',
  'anabasis.landing.lang',
  'anabasis.activeProfile',
  'anabasis.accountProfiles',
]);

export function clearPersonalStorage(): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && /^anabasis[.:]/.test(key) && !DEVICE_KEYS.has(key)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    /* private mode */
  }
}
