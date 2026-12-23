import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import en from '@/i18n/en.json';
import { addSet, endWorkout, startWorkout } from '@/lib/db/queries';
import { db } from '@/lib/db/schema';
import { SEED_EXERCISES, SEED_SKILLS, SEED_SKILL_STEPS } from '@/lib/db/seeds';
import { setCurrentUserId } from '@/lib/db/session';
import { renderAt } from '@/test/render';
import { StepSuggestions } from './StepSuggestions';

const muscleUp = SEED_EXERCISES.find((e) => e.name === 'Muscle-up')!.id;
const show = (props: { skillId?: string; workoutId?: string } = {}) =>
  renderAt('/skills', <ToastProvider><StepSuggestions {...props} /></ToastProvider>);

let workoutId = '';
beforeEach(async () => {
  setCurrentUserId('suggestions');
  await Promise.all(
    [db.workouts, db.sets, db.app_settings, db.user_skill_step_completions, db.user_skill_progress].map((t) => t.clear()),
  );
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
  await db.app_settings.add({ id: 's', user_id: 'suggestions', updated_at: '' } as never);
  const w = await startWorkout('strength');
  await addSet({ workout_id: w.id, exercise_id: muscleUp, weight_kg: 2.5, bodyweight_kg: null, reps: 3, hold_seconds: null });
  await endWorkout(w.id);
  workoutId = w.id;
});

const done = async () =>
  (await db.user_skill_step_completions.toArray()).filter((c) => c.deleted_at == null).length;

describe('η ερώτηση για το σκαλί', () => {
  it('λέει τι έκανε και τι σημαίνει, και το «ναι» αναιρείται', async () => {
    show();
    expect(await screen.findByText(/Muscle-up \+2\.5 kg, 3 .*That is the step “Strict bar muscle-up x1”/)).toBeTruthy();
    expect(screen.getByText(en.skills.fromSets.below_other.replace('{{count}}', '4'))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: en.skills.fromSets.yes }));
    expect(await screen.findByText('You climbed 5 steps, +20 m')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: en.skills.fromSets.yes })).toBeNull());
    expect(await done()).toBe(5);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: en.skills.fromSets.yes })).toBeTruthy();
    expect(await done()).toBe(0);
  });

  it('με το «όχι ακόμα» φεύγει και δεν σημειώνεται τίποτα', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: en.skills.fromSets.no }));
    await waitFor(() => expect(screen.queryByRole('button', { name: en.skills.fromSets.no })).toBeNull());
    expect(await done()).toBe(0);
  });

  it('στη σελίδα ενός skill ή μιας προπόνησης φαίνεται μόνο ό,τι την αφορά', async () => {
    const own = show({ workoutId });
    expect(await screen.findByRole('button', { name: en.skills.fromSets.yes })).toBeTruthy();
    own.unmount();
    const planche = SEED_SKILLS.find((s) => s.name === 'Planche')!.id;
    for (const props of [{ workoutId: 'άλλη' }, { skillId: planche }]) {
      const other = show(props);
      await new Promise((r) => setTimeout(r, 60));
      expect(screen.queryByRole('button', { name: en.skills.fromSets.yes })).toBeNull();
      other.unmount();
    }
  });
});
