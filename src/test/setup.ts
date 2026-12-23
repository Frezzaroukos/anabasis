/**
 * Test setup: IndexedDB σε μνήμη + polyfills, ώστε τα components να
 * render-άρουν πραγματικά (Dexie, Recharts) χωρίς browser.
 */
import 'fake-indexeddb/auto';
import { configure } from '@testing-library/react';

// Με πολλά αρχεία μαζί (CI, γεμάτος επεξεργαστής) το προεπιλεγμένο 1s δεν φτάνει.
// Αλλάζει μόνο πόσο περιμένουμε πριν πούμε «απέτυχε», όχι το τι ελέγχουμε.
configure({ asyncUtilTimeout: 5000 });

// Το jsdom δεν υλοποιεί ResizeObserver· το Recharts ResponsiveContainer το απαιτεί.
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub,
    writable: true,
  });
}
