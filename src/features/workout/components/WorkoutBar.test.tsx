import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { renderAt } from '@/test/render';
import { db } from '@/lib/db';
import { addSet, startWorkout } from '@/lib/db/queries';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import { __resetRestTimer, startRest } from '../restTimer';
import { WorkoutBar } from './WorkoutBar';

const squat = SEED_EXERCISES[0]!;

beforeEach(async () => {
  await Promise.all([db.workouts.clear(), db.sets.clear()]);
  await db.exercises.bulkPut(SEED_EXERCISES);
});
afterEach(() => {
  cleanup();
  __resetRestTimer();
});

describe('WorkoutBar', () => {
  it('λέει ποια προπόνηση είναι, πόσα σετ έχει, και γυρίζει σε αυτήν', async () => {
    const workout = await startWorkout('strength', undefined, null, null, 'Upper');
    await addSet({
      workout_id: workout.id,
      exercise_id: squat.id,
      reps: 5,
      weight_kg: 60,
      bodyweight_kg: null,
      hold_seconds: null,
    });
    renderAt('/history', <WorkoutBar workout={workout} />);

    expect(await screen.findByText('In progress · 1 set')).toBeTruthy();
    const link = screen.getByRole('link', { name: /^Upper.*Continue$/ });
    expect(link.getAttribute('href')).toBe('/workout/active');
  });

  it('όσο τρέχει η ανάπαυση δείχνει πόση μένει, και στο τέλος το λέει', async () => {
    const workout = await startWorkout();
    renderAt('/history', <WorkoutBar workout={workout} />);
    await act(async () => startRest(90));
    expect(screen.getByRole('link').textContent).toContain('Rest 1:30');
    await act(async () => startRest(5, Date.now() - 4900));
    await waitFor(() => expect(screen.getByRole('link').textContent).toContain('Rest over'));
  });

  it('προπόνηση άλλης μέρας λέει τη μέρα της', async () => {
    const workout = await startWorkout('strength', '2025-08-28');
    renderAt('/history', <WorkoutBar workout={workout} />);
    expect(screen.getByRole('link').textContent).toContain('Aug 28, 2025');
  });
});
