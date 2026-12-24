/** Όσα πεδία πείραξε ο ίδιος: ένα συμπληρωμένο από εμάς, όπως το τελευταίο βάρος, δεν είναι δικό του κείμενο. */
const touched = new Set<HTMLInputElement>();

/** Κάτι μισογραμμένο που θα χανόταν με ένα reload. */
function hasDraft(): boolean {
  for (const field of touched) if (!field.isConnected) touched.delete(field);
  if (document.querySelector('[role="dialog"]')) return true;
  return [...touched].some((field) => field.value !== '');
}

/**
 * Μια νέα έκδοση περιμένει ώσπου να μη διακόψει κανέναν. Την παίρνουμε στο άνοιγμα
 * της εφαρμογής ή τη στιγμή που ο χρήστης φεύγει από αυτήν, και ποτέ με ανοιχτή
 * προπόνηση ή μισογραμμένη φόρμα. Όσο περιμένει, ο παλιός worker κρατά τα αρχεία
 * της έκδοσης που τρέχει, άρα δουλεύουν όλες οι σελίδες της και χωρίς σήμα.
 */
export async function keepUpdated(
  isWorkoutOpen: () => Promise<boolean>,
  reload: () => void = () => window.location.reload(),
): Promise<void> {
  const { serviceWorker } = navigator;
  document.addEventListener('input', ({ target }) => touched.add(target as HTMLInputElement));
  const isFree = async () => !hasDraft() && !(await isWorkoutOpen());

  // Ο πρώτος worker αναλαμβάνει μια σελίδα που είναι ήδη φρέσκια.
  let controlled = serviceWorker.controller !== null;
  serviceWorker.addEventListener('controllerchange', () => {
    const updated = controlled;
    controlled = true;
    if (updated) void isFree().then((free) => free && reload());
  });

  const registration = await serviceWorker.register('/sw.js');
  const takeOver = () => registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
  takeOver();
  document.addEventListener('visibilitychange', () => {
    // Ο browser ψάχνει νέα έκδοση μόνο σε πλήρη φόρτωση, και μια εγκατεστημένη
    // εφαρμογή μπορεί να μην κάνει καμία για μέρες.
    if (document.visibilityState === 'visible') void registration.update().catch(() => {});
    else void isFree().then((free) => free && takeOver());
  });
}
