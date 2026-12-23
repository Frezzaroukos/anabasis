import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { initI18n } from '@/i18n';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { SEED_ACTIVITIES } from '@/lib/db/seeds';
import { setCurrentUserId } from '@/lib/db/session';
import { ActivityFormSheet } from './ActivityFormSheet';

const run = SEED_ACTIVITIES.find((a) => a.key === 'run')!;
const stored = async () => (await db.activities.get(run.id))!;

beforeAll(() => initI18n());
beforeEach(async () => {
  setCurrentUserId('activity-form');
  await db.activities.clear();
  await db.activities.add({ ...run, label: 'Run' });
});

/**
 * Ο χρωματικός picker πρέπει να έχει ΟΥΣΙΑΣΤΙΚΟ όνομα («Blue», «Rose red»),
 * όχι το raw tailwind class (`bg-blue-400`) — αλλιώς ο screen reader λέει
 * ασυναρτησίες.
 */
describe('ActivityFormSheet — color picker a11y', () => {
  it('κάθε χρώμα είναι role=radio με ουσιαστικό όνομα χρώματος (όχι tailwind class)', () => {
    render(<ActivityFormSheet open onClose={() => {}} activity={null} />);

    // Όλα τα χρωματικά radios, με το μεταφρασμένο όνομα.
    const blue = screen.getByRole('radio', { name: en.activities.colors.blue });
    expect(blue).toBeTruthy();
    expect(blue.getAttribute('aria-label')).toBe(en.activities.colors.blue);
    // Δεν διαρρέει το raw tailwind class ως όνομα.
    expect(blue.getAttribute('aria-label')).not.toContain('bg-');
    expect(screen.queryByRole('radio', { name: 'bg-blue-400' })).toBeNull();

    // Όλα τα 12 ονόματα υπάρχουν και είναι προσβάσιμα.
    for (const key of Object.values(en.activities.colors)) {
      expect(screen.getAllByRole('radio', { name: key }).length).toBe(1);
    }
  });

  it('επιλέγει χρώμα μετά από click και δείχνει aria-checked', () => {
    render(<ActivityFormSheet open onClose={() => {}} activity={null} />);
    const rose = screen.getByRole('radio', { name: en.activities.colors.rose });
    fireEvent.click(rose);
    expect(rose.getAttribute('aria-checked')).toBe('true');
  });
});

describe('ActivityFormSheet — έτοιμο άθλημα', () => {
  /** Όπως τη δίνει η σελίδα: με το όνομά της στη γλώσσα του χρήστη. */
  async function editInGreek(change: () => void) {
    const onClose = vi.fn();
    render(<ActivityFormSheet open onClose={onClose} activity={{ ...run, label: 'Τρέξιμο' }} />);
    change();
    fireEvent.click(screen.getByRole('button', { name: en.activities.save }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    cleanup();
  }

  it('αλλάζει χωρίς να κλειδώσει τη μετάφραση του ονόματος', async () => {
    await editInGreek(() =>
      fireEvent.click(screen.getByRole('switch', { name: new RegExp(en.activities.tracksDistance) })),
    );
    expect(await stored()).toMatchObject({ label: 'Run', tracks_distance: !run.tracks_distance });
  });

  it('κρατά το όνομα που έγραψε ο χρήστης', async () => {
    await editInGreek(() =>
      fireEvent.change(screen.getByLabelText(en.activities.label), { target: { value: 'Βουνό' } }),
    );
    expect((await stored()).label).toBe('Βουνό');
  });
});
