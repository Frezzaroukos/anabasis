import { describe, expect, it } from 'vitest';
import { DASHBOARD_CARD_KEYS, resolveCardOrder } from './cards';

/**
 * Ο resolver είναι το σημείο όπου «οι προτιμήσεις του χρήστη» συναντούν «το
 * τι υπάρχει σήμερα στον κώδικα». Κάθε test εδώ αντιστοιχεί σε μια αλλαγή
 * που ΘΑ γίνει κάποτε: νέα κάρτα, κάρτα που καταργήθηκε, χαλασμένα δεδομένα.
 */
describe('resolveCardOrder', () => {
  it('χωρίς προτιμήσεις: πρώτα όσα αφορούν το σήμερα, τα στατιστικά κρυμμένα', () => {
    const out = resolveCardOrder(undefined);
    expect(out.map((c) => c.key)).toEqual([...DASHBOARD_CARD_KEYS]);
    const visible = out.filter((c) => c.visible).map((c) => c.key);
    expect(visible).toEqual(['skillLadder', 'scheduled', 'goals', 'community', 'prs', 'recentActivity']);
  });

  it('όποιος έχει διαλέξει στατιστικά τα κρατά', () => {
    const out = resolveCardOrder([{ key: 'heatmap', visible: true }]);
    expect(out[0]).toEqual({ key: 'heatmap', visible: true });
  });

  it('κρατά τη σειρά του χρήστη', () => {
    const out = resolveCardOrder([
      { key: 'prs', visible: true },
      { key: 'goals', visible: true },
    ]);
    expect(out.slice(0, 2).map((c) => c.key)).toEqual(['prs', 'goals']);
  });

  it('νέα κάρτα του κώδικα μπαίνει στο τέλος ΟΡΑΤΗ, όχι κρυμμένη', () => {
    // Ο χρήστης είχε αποθηκεύσει προτιμήσεις πριν υπάρξει η κάρτα «goals».
    const prefs = DASHBOARD_CARD_KEYS.filter((k) => k !== 'goals').map((key) => ({
      key,
      visible: true,
    }));
    const out = resolveCardOrder(prefs);
    const goals = out.find((c) => c.key === 'goals');
    expect(goals).toBeDefined();
    expect(goals!.visible).toBe(true);
    expect(out.at(-1)!.key).toBe('goals');
  });

  it('αγνοεί κλειδιά που δεν υπάρχουν πια', () => {
    const out = resolveCardOrder([
      { key: 'καταργημένη-κάρτα', visible: true },
      { key: 'prs', visible: false },
    ]);
    expect(out.map((c): string => c.key)).not.toContain('καταργημένη-κάρτα');
    expect(out.find((c) => c.key === 'prs')!.visible).toBe(false);
  });

  it('αγνοεί διπλοεγγραφές του ίδιου κλειδιού', () => {
    const out = resolveCardOrder([
      { key: 'prs', visible: false },
      { key: 'prs', visible: true },
    ]);
    expect(out.filter((c) => c.key === 'prs')).toHaveLength(1);
    expect(out[0]!.visible).toBe(false);
  });

  it('επιστρέφει πάντα ΟΛΑ τα υπαρκτά κλειδιά', () => {
    const out = resolveCardOrder([{ key: 'body', visible: false }]);
    expect(out).toHaveLength(DASHBOARD_CARD_KEYS.length);
  });
});
