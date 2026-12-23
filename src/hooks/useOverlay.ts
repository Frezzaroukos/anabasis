import { useEffect, useRef } from 'react';

/**
 * Τα παράθυρα (sheet, dialog, παλέτα) μοιράζονται μία στοίβα: το «πίσω» και το
 * Escape κλείνουν μόνο το πιο πάνω, και όσο υπάρχει ένα ανοιχτό η σελίδα από κάτω
 * δεν κυλά. Χωρίς στοίβα, η «Ακύρωση» μιας ερώτησης έκλεινε και τη φόρμα κάτω από
 * αυτήν, μαζί με ό,τι είχες γράψει.
 *
 * Κάθε ανοιχτό παράθυρο κρατά μία εγγραφή στο ιστορικό του browser, γιατί μόνο
 * έτσι το «πίσω» του Android το κλείνει αντί να φύγει από τη σελίδα. Η εγγραφή
 * γράφει πόσα παράθυρα ήταν ανοιχτά (`overlay`) και κρατά το `idx` του router.
 */
interface Overlay {
  close: () => void;
}

const open: Overlay[] = [];
const waiting: (() => void)[] = [];
/** Παράθυρο έκλεισε από την οθόνη και η εγγραφή του περιμένει να φύγει. */
let releasing = false;
/** Ζητήσαμε εμείς βήμα πίσω: το επόμενο popstate δεν είναι ο χρήστης. */
let stepping = false;
let pageIdx = 0;
let listening = false;

const entry = () => window.history.state as { idx?: number; overlay?: number } | null;
const depth = () => entry()?.overlay ?? 0;
const hold = () => window.history.pushState({ ...entry(), overlay: open.length }, '');

/** Φέρνει το ιστορικό στο ίδιο βάθος με τη στοίβα και μετά αφήνει ό,τι περίμενε. */
function settle() {
  releasing = false;
  const extra = depth() - open.length;
  if (extra > 0) {
    stepping = true;
    window.history.go(-extra);
    return;
  }
  if (extra < 0) hold();
  pageIdx = entry()?.idx ?? 0;
  for (const action of waiting.splice(0)) action();
}

function onPopState() {
  if (stepping) {
    stepping = false;
    settle();
    return;
  }
  const cameBack = (entry()?.idx ?? 0) < pageIdx;
  pageIdx = entry()?.idx ?? 0;
  if (open.length > depth()) {
    for (const overlay of open.splice(depth()).reverse()) overlay.close();
  } else if (depth() > open.length) {
    // Έμεινε από παράθυρο που έκλεισε με αλλαγή σελίδας: το προσπερνάμε.
    window.history.go(cameBack ? -1 : 1);
  }
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const top = open.at(-1);
  if (!top) return;
  event.preventDefault();
  top.close();
}

function lockPage() {
  document.body.style.overflow = open.length > 0 ? 'hidden' : '';
}

export function useOverlay(isOpen: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    if (!listening) {
      listening = true;
      window.addEventListener('popstate', onPopState);
      window.addEventListener('keydown', onKeyDown);
    }
    const overlay: Overlay = { close: () => close.current() };
    open.push(overlay);
    if (depth() < open.length && !stepping) hold();
    lockPage();
    return () => {
      const at = open.indexOf(overlay);
      if (at !== -1) {
        open.splice(at, 1);
        // Όχι αμέσως: στο ίδιο κλικ μπορεί να ανοίγει άλλο παράθυρο ή άλλη σελίδα.
        if (!releasing) {
          releasing = true;
          window.setTimeout(settle);
        }
      }
      lockPage();
    };
  }, [isOpen]);
}

/**
 * Για ό,τι ακολουθεί το κλείσιμο ενός παραθύρου και αλλάζει σελίδα: περιμένει να
 * φύγει η εγγραφή του, αλλιώς το βήμα πίσω ακυρώνει τη νέα σελίδα.
 */
export function afterOverlayCloses(action: () => void): void {
  if (open.length === 0 && !releasing && !stepping) {
    action();
    return;
  }
  waiting.push(action);
  // Αν τελικά δεν κλείσει κανένα παράθυρο, η ενέργεια δεν χάνεται.
  window.setTimeout(() => {
    const at = waiting.indexOf(action);
    if (at !== -1) waiting.splice(at, 1).forEach((run) => run());
  }, 500);
}
