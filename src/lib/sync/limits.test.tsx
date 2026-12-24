/**
 * Ό,τι δεν δέχεται ο server μένει στη συσκευή και το μαθαίνει ο χρήστης. Τα υπόλοιπα
 * συγχρονίζονται κανονικά, και προς τις δύο κατευθύνσεις.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SyncNotice } from '@/components/layout/SyncNotice';
import { login, freshDevice, signup, startCloud } from '../../test/devices';
import { renderAt } from '../../test/render';
import { logout, UnsyncedChangesError } from '../api/auth';
import { api } from '../api/client';
import { importAll } from '../db/backup';
import {
  createExercise,
  softDeleteWorkout,
  endWorkout,
  saveBodyMetric,
  startWorkout,
} from '../db/queries';
import { db } from '../db/schema';
import type { Exercise } from '../db/types';
import { readCursors, writeCursors } from './cursors';
import { syncNow } from './index';

const cloud = startCloud();
const KB = 1024;

async function workoutWithNotes(title: string, notes: string) {
  const workout = await startWorkout('strength', '2026-12-20', null, null, title);
  await endWorkout(workout.id);
  await editNotes(workout.id, notes);
  return workout.id;
}
const editNotes = (id: string, notes: string) =>
  db.workouts.update(id, { notes, updated_at: new Date(Date.now() + 5).toISOString() });
const cloudWeights = (id: string) =>
  cloud.server.live(id, 'body_metrics').map((row) => row.weight_kg);
/** Άλλη συσκευή έγραψε κάτι, για να φανεί αν το pull τρέχει ακόμα. */
function writeElsewhere(accountId: string) {
  const at = new Date().toISOString();
  cloud.server.seed(accountId, 'exercises', {
    id: 'from-laptop',
    user_id: accountId,
    name: 'Dip',
    created_at: at,
    updated_at: at,
  });
}
const hasLaptopExercise = async () => (await db.exercises.get('from-laptop')) !== undefined;

describe('γραμμή χωρίς κανονικό id', () => {
  it('από αντίγραφο δεν μπαίνει, και η επόμενη μέτρηση φτάνει', async () => {
    const { id } = await signup('me@example.com');
    const row = { id: 7, user_id: 'x', name: 'Dip', updated_at: '2026-12-01T10:00:00.000Z' };
    await importAll(
      JSON.stringify({ format: 'anabasis-backup', version: 3, data: { exercises: [row] } }),
    );
    await saveBodyMetric('2026-12-20', { weight_kg: 80.5 });
    await syncNow();
    expect(cloudWeights(id)).toEqual([80.5]);
  });

  it('συσκευή που την έχει ήδη ξαναρχίζει να συγχρονίζει', async () => {
    const { id } = await signup('me@example.com');
    const exercise = await createExercise({ name: 'Dip' });
    await db.exercises.add({ ...exercise, id: 7 } as unknown as Exercise);
    writeElsewhere(id);
    await saveBodyMetric('2026-12-20', { weight_kg: 90.5 });
    await syncNow();
    expect(cloudWeights(id)).toEqual([90.5]);
    expect(await hasLaptopExercise()).toBe(true);
  });
});

describe('μεγάλο ιστορικό', () => {
  it('φεύγει σε περισσότερα αιτήματα, κάτω από το όριο του server', async () => {
    const { id } = await signup('me@example.com');
    for (let i = 0; i < 90; i += 1) await workoutWithNotes(`Μέρα ${i}`, 'x'.repeat(60 * KB));
    cloud.server.pushSizes.length = 0;
    await syncNow();
    expect(cloud.server.live(id, 'workouts')).toHaveLength(90);
    expect(cloud.server.pushSizes.length).toBeGreaterThan(1);
    expect(Math.max(...cloud.server.pushSizes)).toBeLessThan(2.1 * KB * KB);
  });
});

describe('στοιχείο πολύ μεγάλο για τον server', () => {
  const huge = 'ω'.repeat(40 * KB); // 80 KB: το όριο μετρά bytes, όχι γράμματα

  it('μένει έξω μόνο του, το λέμε με το όνομά του, και ανεβαίνει μόλις μικρύνει', async () => {
    const { id } = await signup('me@example.com');
    const workout = await workoutWithNotes('Πόδια', huge);
    await saveBodyMetric('2026-12-20', { weight_kg: 74 });
    writeElsewhere(id);
    await syncNow();

    expect(cloudWeights(id)).toEqual([74]);
    expect(await hasLaptopExercise()).toBe(true);
    expect(cloud.server.live(id, 'workouts')).toEqual([]);

    const notice = renderAt('/', <SyncNotice />);
    const link = screen.getByRole('link', { name: 'Workout, Πόδια, Dec 20, 2026' });
    expect(link.getAttribute('href')).toBe(`/history/${workout}`);
    notice.unmount();
    await expect(logout()).rejects.toBeInstanceOf(UnsyncedChangesError);

    // Δεν ξεχνιέται στους επόμενους κύκλους, που δεν το ξαναστέλνουν.
    await syncNow();
    expect(readCursors().held).toHaveLength(1);

    await editNotes(workout, 'Πιο σύντομα');
    await syncNow();
    expect(cloud.server.live(id, 'workouts')).toMatchObject([{ notes: 'Πιο σύντομα' }]);
    renderAt('/', <SyncNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('δεν σβήνεται όταν ο server ζητήσει να ξεκινήσουμε από την αρχή', async () => {
    await signup('me@example.com');
    const workout = await workoutWithNotes('Πόδια', huge);
    await syncNow();
    vi.spyOn(api, 'syncPull').mockResolvedValueOnce({
      changes: [],
      cursor: 0,
      has_more: false,
      epoch: 'epoch-1',
      reset_required: true,
    });
    writeCursors({ lastPushAt: new Date(Date.now() + 1000).toISOString() });
    await syncNow();
    expect(await db.workouts.get(workout)).toBeTruthy();
    expect(readCursors().held).toHaveLength(1);
  });

  it('βρίσκεται κι όταν ο server μετρά πιο αυστηρά από εμάς', async () => {
    const { id } = await signup('me@example.com');
    cloud.server.maxRowBytes = 10 * KB;
    const workout = await workoutWithNotes('Πόδια', 'x'.repeat(20 * KB));
    for (let i = 1; i <= 20; i += 1) {
      await saveBodyMetric(`2026-11-${String(i).padStart(2, '0')}`, { weight_kg: 70 + i });
    }
    await syncNow();
    expect(cloudWeights(id)).toHaveLength(20);
    expect(readCursors().held.map((row) => row.id)).toEqual([workout]);
  });

  it('η διαγραφή του φτάνει στις άλλες συσκευές', async () => {
    const { id } = await signup('me@example.com');
    const workout = await workoutWithNotes('Πόδια', 'μικρό');
    await syncNow();
    expect(cloud.server.live(id, 'workouts')).toHaveLength(1);
    await editNotes(workout, huge);
    await softDeleteWorkout(workout);
    await syncNow();
    expect(cloud.server.live(id, 'workouts')).toEqual([]);
    expect(readCursors().held).toEqual([]);

    await freshDevice();
    await login('me@example.com');
    expect(await db.workouts.filter((row) => row.deleted_at == null).count()).toBe(0);
  });
});

describe('γεμάτος λογαριασμός', () => {
  it('συνεχίζει να κατεβάζει, το λέει, και ελευθερώνεται με μια διαγραφή', async () => {
    const { id } = await signup('me@example.com');
    const old = await workoutWithNotes('Παλιά', '');
    await syncNow();
    cloud.server.maxRows = cloud.server.accounts.get(id)!.rows.size;

    await saveBodyMetric('2026-12-20', { weight_kg: 74 });
    writeElsewhere(id);
    await syncNow();
    expect(await hasLaptopExercise()).toBe(true);
    const notice = renderAt('/', <SyncNotice />);
    expect(screen.getByText('Your account is full')).toBeTruthy();
    notice.unmount();

    // Η διαγραφή φτάνει, αν και υπάρχουν καινούρια που δεν χωράνε.
    await softDeleteWorkout(old);
    await syncNow();
    expect(cloud.server.live(id, 'workouts')).toEqual([]);

    cloud.server.maxRows = Infinity;
    await syncNow();
    expect(cloudWeights(id)).toEqual([74]);
    renderAt('/', <SyncNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
