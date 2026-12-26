import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '@/styles/globals.css';
import { detectLanguage, initI18n } from '@/i18n';
import { applyTheme, followDevice, getStoredTheme, settleTheme } from '@/lib/theme';
import { IS_DESKTOP_APP } from '@/lib/api/client';
import { keepUpdated } from '@/lib/pwa';
import { IS_DEMO } from '@/lib/demo';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { initSession } from '@/lib/db/session';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

// Εφάρμοσε το αποθηκευμένο θέμα ΠΡΙΝ το πρώτο render, ώστε να μην αναβοσβήσει.
settleTheme();
applyTheme(getStoredTheme());
followDevice();
initSession();

// Όποιος ρίχνει μια ματιά στο παράδειγμα δεν κατεβάζει όλη την εφαρμογή για χρήση χωρίς σήμα.
if (import.meta.env.PROD && !IS_DESKTOP_APP && !IS_DEMO && 'serviceWorker' in navigator) {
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
 * Η γραμματοσειρά στο αλφάβητο του χρήστη. Χωρίς αυτήν η σελίδα ζωγραφιζόταν πρώτα με
 * τη γραμματοσειρά της συσκευής και άλλαζε ύψος μόλις έφτανε. Ένα αργό δίκτυο δεν κρατά
 * την εφαρμογή κλειστή.
 */
function loadFont(): Promise<unknown> {
  const letters = detectLanguage() === 'el' ? 'Aα' : 'A';
  const font = document.fonts.load('600 1em "Commissioner Variable"', letters);
  return Promise.race([font.catch(() => {}), new Promise((done) => setTimeout(done, 400))]);
}

// Η γλώσσα είναι ξεχωριστό chunk. Περιμένουμε τη δική του πριν το πρώτο
// render, αλλιώς η Αρχική θα έδειχνε κλειδιά i18n.
void Promise.all([
  initI18n().catch((err: unknown) => {
    console.error('[i18n]', err);
  }),
  loadFont(),
]).then(() => {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
