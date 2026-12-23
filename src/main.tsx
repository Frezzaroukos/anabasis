import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
/*
 * Fonts: bundled τοπικά (fontsource) — offline-first app δεν φορτώνει από
 * CDN. Fira Sans Condensed/Manrope/JetBrains Mono = τα verified με πλήρη
 * ελληνικά subsets (τα «αθλητικά» Oswald/Bebas/Space Grotesk ΔΕΝ έχουν).
 */
import '@fontsource/fira-sans-condensed/500.css';
import '@fontsource/fira-sans-condensed/600.css';
import '@fontsource/fira-sans-condensed/700.css';
import '@fontsource-variable/manrope';
import '@fontsource-variable/jetbrains-mono';
import '@/styles/globals.css';
import { detectLanguage, initI18n } from '@/i18n';
import { applyTheme, getStoredTheme } from '@/lib/theme';
import { IS_DESKTOP_APP } from '@/lib/api/client';
import { keepUpdated } from '@/lib/pwa';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { initSession } from '@/lib/db/session';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

// Εφάρμοσε το αποθηκευμένο θέμα ΠΡΙΝ το πρώτο render, ώστε να μην αναβοσβήσει.
applyTheme(getStoredTheme());
initSession();

if (import.meta.env.PROD && !IS_DESKTOP_APP && 'serviceWorker' in navigator) {
  // Μετά το load, για να μη μοιράζεται το δίκτυο με το πρώτο άνοιγμα.
  window.addEventListener('load', () => {
    void keepUpdated(async () => {
      const { getActiveWorkout } = await import('@/lib/db/queries');
      const workout = await getActiveWorkout();
      return workout != null && isStillTraining(workout);
    }).catch(() => {
      /* ιδιωτική περιήγηση: δουλεύει, απλώς όχι χωρίς σύνδεση */
    });
  });
}

/**
 * Οι γραμματοσειρές της πρώτης οθόνης, στο αλφάβητο του χρήστη. Χωρίς αυτές η σελίδα
 * ζωγραφιζόταν πρώτα με τη γραμματοσειρά της συσκευής και άλλαζε ύψος μόλις έφταναν.
 * Ένα αργό δίκτυο δεν κρατά την εφαρμογή κλειστή.
 */
function loadFonts(): Promise<unknown> {
  const letters = detectLanguage() === 'el' ? 'Aα' : 'A';
  const fonts = ['Manrope Variable', 'JetBrains Mono Variable', 'Fira Sans Condensed'].map(
    (family) => document.fonts.load(`600 1em "${family}"`, letters),
  );
  return Promise.race([Promise.allSettled(fonts), new Promise((done) => setTimeout(done, 400))]);
}

// Η γλώσσα είναι ξεχωριστό chunk. Περιμένουμε τη δική του πριν το πρώτο
// render, αλλιώς η Αρχική θα έδειχνε κλειδιά i18n.
void Promise.all([
  initI18n().catch((err: unknown) => {
    console.error('[i18n]', err);
  }),
  loadFonts(),
]).then(() => {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
