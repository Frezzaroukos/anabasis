import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { setCurrentUserId } from '@/lib/db/session';
import { addSet, endWorkout, localDay, startWorkout } from '@/lib/db/queries';
import { WeeklyVolumeCard } from './WeeklyVolumeCard';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

beforeEach(async () => {
  setCurrentUserId('weekly-volume-card');
  await db.workouts.clear();
  await db.sets.clear();
});

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDay(d);
}

async function seedVolume(date: string | undefined, weightKg: number): Promise<void> {
  const w = await startWorkout('strength', date);
  await addSet({
    workout_id: w.id,
    exercise_id: 'ex-00000000-0000-4000-8000-000000000001',
    weight_kg: weightKg,
    bodyweight_kg: null,
    reps: 10,
    hold_seconds: null,
  });
  await endWorkout(w.id);
}

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18next}>{ui}</I18nextProvider>;

/** Το παράθυρο είναι κυλιόμενο 7ήμερο, όχι εβδομάδα Δευτέρα ως Κυριακή, και το κείμενο το λέει. */
describe('WeeklyVolumeCard', () => {
  it('διπλάσιος όγκος: «+100%» και τα δύο ποσά με τα διαστήματά τους', async () => {
    await seedVolume(daysAgo(8), 100); // 100 × 10 = 1000, προηγούμενες 7
    await seedVolume(undefined, 200); // 200 × 10 = 2000, τελευταίες 7
    const { container } = render(wrap(<WeeklyVolumeCard />));
    await waitFor(() => expect(container.textContent).toContain('2000'));
    expect(screen.getByText('7-day volume')).toBeTruthy();
    expect(container.textContent).toContain('previous 7 days: 1000 kg');
    expect(screen.getByText('+100%')).toBeTruthy();
  });

  it('λιγότερος όγκος: το ποσοστό έχει μείον', async () => {
    await seedVolume(daysAgo(8), 100);
    await seedVolume(undefined, 40);
    render(wrap(<WeeklyVolumeCard />));
    expect(await screen.findByText('−60%')).toBeTruthy();
  });

  it('χωρίς προηγούμενες μέρες δεν υπάρχει σύγκριση, και ο μικρός όγκος φαίνεται ολόκληρος', async () => {
    await seedVolume(undefined, 42); // 42 × 10 = 420 kg
    const { container } = render(wrap(<WeeklyVolumeCard />));
    await waitFor(() => expect(container.textContent).toContain('420'));
    expect(container.textContent).not.toContain('%');
  });
});
