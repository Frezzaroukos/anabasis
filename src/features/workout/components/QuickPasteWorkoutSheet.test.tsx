import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { localDay } from '@/lib/db/queries';
import { setCurrentUserId } from '@/lib/db/session';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { QuickPasteWorkoutSheet } from './QuickPasteWorkoutSheet';
import { loadPasteMemory } from '../pasteMemory';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  },
  configurable: true,
});

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  }
});

beforeEach(async () => {
  store.clear();
  setCurrentUserId('paste-sheet-profile');
  await db.exercises.clear();
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.workouts.clear();
  await db.sets.clear();
});

const renderSheet = (onSaved = vi.fn()) =>
  render(
    <I18nextProvider i18n={i18next}>
      <QuickPasteWorkoutSheet open onClose={vi.fn()} onSaved={onSaved} />
    </I18nextProvider>,
  );

const type = (text: string) =>
  fireEvent.change(screen.getByLabelText(en.workout.pasteNotes), { target: { value: text } });

describe('QuickPasteWorkoutSheet', () => {
  it('shows parsed sets and lets the user fix the numbers inline', async () => {
    renderSheet();
    type('Bench: 80kg 5+4');
    await screen.findByText(/80 kg × 5/);
    const edit = screen.getByLabelText(en.workout.pasteNotesEditSets);
    fireEvent.change(edit, { target: { value: '90kg 3x3' } });
    await waitFor(() => expect(screen.getAllByText(/90 kg × 3/)).toHaveLength(3));
    expect(screen.queryByText(/80 kg × 5/)).toBeNull();
  });

  it('flags a line with no valid set and keeps it out of the save count', async () => {
    renderSheet();
    type('Bench 80kg 0');
    const alert = await screen.findByText(en.workout.pasteNotesUnreadable);
    expect(alert).toBeTruthy();
    const save = screen.getByRole('button', { name: /Save/i });
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });

  it('flags suspicious values (900kg)', async () => {
    renderSheet();
    type('Bench 900kg 5');
    expect(await screen.findByText(en.workout.pasteNotesSuspect)).toBeTruthy();
  });

  it('saves and remembers a corrected exercise match', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    type('Rows machine: 40kg 8,8');
    await screen.findAllByText(/40 kg × 8/);
    await screen.findByRole('option', { name: 'Inverted Rows' }); // η βιβλιοθήκη φορτώνει ασύγχρονα
    const select = screen.getByLabelText(en.workout.pasteNotesMatchExercise) as HTMLSelectElement;
    const inverted = SEED_EXERCISES.find((e) => e.name === 'Inverted Rows')!;
    fireEvent.change(select, { target: { value: inverted.id } });
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(Object.values(loadPasteMemory())).toContain(inverted.id);
    const sets = await db.sets.toArray();
    expect(sets.filter((s) => s.exercise_id === inverted.id)).toHaveLength(2);
  });

  it('names the workout after what was written next to its date', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    type('27/11/2026 Push day\nBench: 80kg 5+4');
    await screen.findByText(/80 kg × 5/);
    const name = screen.getByLabelText(en.workout.pasteNotesWorkoutName) as HTMLInputElement;
    expect(name.value).toBe('Push day');
    fireEvent.change(name, { target: { value: '' } });
    expect(name.value).toBe('');
    fireEvent.change(name, { target: { value: 'Chest' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(await db.workouts.toArray()).toMatchObject([{ workout_type: 'Chest' }]);
  });

  it('makes a new exercise under the written name, as a hold when seconds were written', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    type('Tuck front lever 2x12s rest 90s');
    await screen.findAllByText('12s');
    expect(screen.getByText('Kept as a note: rest 90s')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(await db.sets.count()).toBe(2);
    const made = (await db.exercises.toArray()).find((e) => e.name === 'Tuck front lever');
    expect(made).toMatchObject({ default_unit: 'sec', is_bodyweight: true });
    for (const set of await db.sets.toArray()) {
      expect(set).toMatchObject({
        exercise_id: made!.id,
        hold_seconds: 12,
        reps: null,
        notes: 'rest 90s',
      });
    }
  });

  it('offers a new exercise under what you wrote, never a second one with the same name', async () => {
    renderSheet();
    type('Rows machine: 40kg 8,8\nBench press: 80kg 5');
    await screen.findByText(/80 kg × 5/);
    await waitFor(() =>
      expect(screen.getAllByRole('option', { name: /Create/ }).map((o) => o.textContent)).toEqual([
        '+ Create "Rows machine"',
      ]),
    );
  });

  it('warns when seconds were written for an exercise that counts reps', async () => {
    renderSheet();
    type('Bench press 3x30s');
    const select = (await screen.findByLabelText(
      en.workout.pasteNotesMatchExercise,
    )) as HTMLSelectElement;
    await screen.findByRole('option', { name: 'Push-ups' });
    const pushUps = SEED_EXERCISES.find((e) => e.name === 'Push-ups')!;
    fireEvent.change(select, { target: { value: pushUps.id } });
    expect(await screen.findByText(en.workout.pasteNotesSecondsAsReps)).toBeTruthy();
  });

  it('splits multi-workout paste by date headers and saves each workout on its date', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    type(`Παρασκευή 27-11-2026\nBench: 100kg 1\n\nΠέμπτη 03-12-2026\nSquat: 115kg 2+2`);
    await screen.findByText(/100 kg × 1/);
    await screen.findAllByText(/115 kg × 2/);
    fireEvent.click(screen.getByRole('button', { name: /Save 2 workouts/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const workouts = await db.workouts.toArray();
    expect(workouts).toHaveLength(2);
    expect(workouts.map((w) => w.started_at.slice(0, 10)).sort()).toEqual(['2026-11-27', '2026-12-03']);
  });

  it('offers the day that fits when the weekday and the date disagree', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    type('Τρίτη 02-12-2025\nBench: 100kg 1\n\nΠέμπτη 02-12-2025\nSquat: 115kg 2');
    await screen.findByText(/100 kg × 1/);
    // Η 2/12/2025 ήταν Τρίτη: μόνο η δεύτερη επικεφαλίδα θέλει διόρθωση.
    fireEvent.click(screen.getByRole('button', { name: 'Use Thursday, December 4, 2025' }));
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Save 2 workouts/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const days = (await db.workouts.toArray()).map((w) => w.started_at.slice(0, 10)).sort();
    expect(days).toEqual(['2025-12-02', '2025-12-04']);
  });

  it('never saves a workout in the future', async () => {
    const onSaved = vi.fn();
    renderSheet(onSaved);
    const next = new Date(Date.now() + 3 * 86_400_000);
    type(`27-11-2025\nBench: 100kg 1\n\n${localDay(next)}\nSquat: 115kg 2`);
    expect(await screen.findByText(en.workout.pasteNotesFutureDate)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Save 2 workouts/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const days = (await db.workouts.toArray()).map((w) => localDay(new Date(w.started_at))).sort();
    expect(days).toEqual(['2025-11-27', localDay()]);
  });

  it('keeps a correction on its exercise when a line is added above it', async () => {
    renderSheet();
    type('Bench: 80kg 5');
    await screen.findByText(/80 kg × 5/);
    fireEvent.change(screen.getByLabelText(en.workout.pasteNotesEditSets), { target: { value: '90kg 3' } });
    await screen.findByText(/90 kg × 3/);
    type('Squat: 115kg 2\nBench: 80kg 5');
    await screen.findByText(/115 kg × 2/);
    expect(screen.getByText(/90 kg × 3/)).toBeTruthy();
    expect(screen.queryByText(/80 kg × 5/)).toBeNull();
  });
});
