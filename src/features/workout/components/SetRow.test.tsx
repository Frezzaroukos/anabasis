import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import type { SetEntry } from '@/lib/db/types';
import { chooseAction } from '@/test/menu';
import { ToastProvider } from '@/components/ui/toast';
import { SetRow } from './SetRow';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  }
});

const set = {
  id: 's1', workout_id: 'w1', exercise_id: 'e1', set_number: 1, weight_kg: 17.5, bodyweight_kg: 75,
  reps: 8, rest_pause_reps: [], hold_seconds: null, rpe: null, rir: null, tempo: null, is_warmup: false,
  is_failure: false, set_type: 'normal', group_id: null, notes: null, rest_seconds: null,
  created_at: '2026-11-21T18:00:00.000Z', updated_at: '2026-11-21T18:00:00.000Z', deleted_at: null,
} as SetEntry;

beforeEach(async () => {
  await db.sets.clear();
  await db.sets.put(set);
});

const renderRow = (props: Partial<Parameters<typeof SetRow>[0]> = {}) =>
  render(
    <I18nextProvider i18n={i18next}>
      <ToastProvider>
        <SetRow set={set} position={1} bodyweight {...props} />
      </ToastProvider>
    </I18nextProvider>,
  );

const row = () => screen.getByRole('button', { name: '#1 BW+17.5kg × 8 Edit' });
const swipe = (from: number, to: number) => {
  fireEvent.pointerDown(row(), { pointerId: 1, clientX: from });
  fireEvent.pointerMove(row(), { pointerId: 1, clientX: (from + to) / 2 });
  fireEvent.pointerMove(row(), { pointerId: 1, clientX: to });
  fireEvent.pointerUp(row(), { pointerId: 1, clientX: to });
  // Ο browser στέλνει click και μετά από σύρσιμο με ποντίκι.
  fireEvent.click(row(), { detail: 1 });
};

describe('SetRow', () => {
  it('άγγιγμα πάνω στο σετ ανοίγει την επεξεργασία', () => {
    renderRow();
    fireEvent.pointerDown(row(), { pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(row(), { pointerId: 1, clientX: 102 });
    fireEvent.click(row(), { detail: 1 });
    expect(screen.getByLabelText<HTMLInputElement>(en.workout.reps).value).toBe('8');
  });

  it('το σύρσιμο δείχνει τη διαγραφή, δεν ανοίγει επεξεργασία', async () => {
    renderRow();
    swipe(200, 100);
    expect(screen.queryByLabelText(en.workout.reps)).toBeNull();

    fireEvent.click(screen.getByText('Delete'));
    await waitFor(async () => expect((await db.sets.get('s1'))?.deleted_at).not.toBeNull());
  });

  it('με ανοιχτή διαγραφή, ένα άγγιγμα απλώς την κλείνει', () => {
    renderRow();
    swipe(200, 100);
    fireEvent.pointerDown(row(), { pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(row(), { pointerId: 1, clientX: 100 });
    fireEvent.click(row(), { detail: 1 });
    expect(screen.queryByLabelText(en.workout.reps)).toBeNull();

    fireEvent.click(row(), { detail: 1 });
    expect(screen.getByLabelText(en.workout.reps)).toBeTruthy();
  });

  it('μικρό σύρσιμο γυρίζει πίσω χωρίς να αλλάξει κάτι', async () => {
    renderRow();
    swipe(200, 180);
    expect(screen.getByText('Delete').className).toContain('invisible');
    expect(screen.queryByLabelText(en.workout.reps)).toBeNull();
    expect((await db.sets.get('s1'))?.deleted_at).toBeNull();
  });

  it('το «⋯» λέει τι κάνει με λέξεις και διαγράφει με αναίρεση', async () => {
    renderRow();
    await chooseAction('Set 1: BW+17.5kg × 8', 'Delete');
    await waitFor(async () => expect((await db.sets.get('s1'))?.deleted_at).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await db.sets.get('s1'))?.deleted_at).toBeNull());
  });

  it('η μετακίνηση σε άλλη άσκηση υπάρχει μόνο όπου υποστηρίζεται', async () => {
    const { unmount } = renderRow();
    fireEvent.click(screen.getByRole('button', { name: /^Actions for Set 1/ }));
    const menu = await screen.findByRole('dialog');
    expect(within(menu).queryByRole('button', { name: en.workout.moveSet })).toBeNull();
    unmount();

    const onMoveToExercise = vi.fn();
    renderRow({ onMoveToExercise });
    await chooseAction('Set 1: BW+17.5kg × 8', en.workout.moveSet);
    await waitFor(() => expect(onMoveToExercise).toHaveBeenCalledOnce());
  });
});
