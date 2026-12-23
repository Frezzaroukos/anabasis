/**
 * Αν έγινε το πρώτο στήσιμο σε αυτή τη συσκευή. Χωριστά από τη (lazy) οθόνη του,
 * ώστε το AppShell να αποφασίζει χωρίς να κατεβάσει τον κώδικά της.
 */
const KEY = 'anabasis.onboarded';

export function hasOnboarded(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    // Private browsing / disabled storage — μην μπλοκάρεις το app, δείξε το app.
    return true;
  }
}

export function setOnboarded(): void {
  try {
    window.localStorage.setItem(KEY, '1');
  } catch {
    /* θα ξαναρωτήσει στο επόμενο άνοιγμα */
  }
}
