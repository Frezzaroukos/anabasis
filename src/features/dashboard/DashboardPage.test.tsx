import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { getAscent } from '@/lib/db/ascent';
import {
  achieveStep,
  addSet,
  endWorkout,
  localDay,
  saveBodyMetric,
  startWorkout,
  updateSettings,
} from '@/lib/db/queries';
import { SEED_EXERCISES, SEED_SKILLS, SEED_SKILL_STEPS } from '@/lib/db/seeds';
import { defaultSettingsRow } from '@/lib/db/rowIdentity';
import { setCurrentUserId } from '@/lib/db/session';
import { createMemoryStorage } from '@/test/fakeServer';
import { renderAt } from '@/test/render';
import { DashboardPage } from './DashboardPage';

vi.mock('@/lib/api/session', () => ({ useAccount: () => null, trialDaysLeft: () => null }));

const squat = SEED_EXERCISES.find((e) => e.name === 'Back Squat')!;
const set = (workout_id: string, weight_kg: number) =>
  addSet({ workout_id, exercise_id: squat.id, weight_kg, bodyweight_kg: null, reps: 5, hold_seconds: null });

beforeEach(async () => {
  // Κάθε test αρχίζει από καθαρή συσκευή: η σκηνή θυμάται το υψόμετρο στο localStorage.
  vi.stubGlobal('localStorage', createMemoryStorage());
  await db.exercises.bulkPut(SEED_EXERCISES);
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('αρχική χωρίς τίποτα γραμμένο', () => {
  it('στέκεσαι στη βάση του πρώτου βουνού και η πρώτη προπόνηση είναι ένα πάτημα', async () => {
    setCurrentUserId('home-empty');
    renderAt('/', <DashboardPage />);
    expect(await screen.findByText('Lycabettus, 277 m to the summit')).toBeTruthy();
    expect(screen.getByText('0 m')).toBeTruthy();
    expect(await screen.findByText(en.today.first)).toBeTruthy();
    // Κάρτες με μηδενικά θα έδειχναν σαν να μετρήθηκε κάτι.
    expect(screen.queryByText(en.dashboard.consistency)).toBeNull();
    expect(screen.queryByText('0/7')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: en.dashboard.start }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/workout/active'),
    );
  });
});

describe('αρχική με προπονήσεις', () => {
  beforeEach(async () => {
    setCurrentUserId('home-data');
    await db.app_settings.put(defaultSettingsRow('home-data'));
    if ((await getAscent()).points > 0) return;
    const first = await startWorkout('strength', '2026-08-10');
    await set(first.id, 90);
    await endWorkout(first.id);
    const today = await startWorkout();
    await set(today.id, 100);
    await endWorkout(today.id);
    const skill = SEED_SKILLS.find((s) => s.name === 'Back Lever')!;
    const step = SEED_SKILL_STEPS.find((s) => s.skill_id === skill.id && s.step_number === 1)!;
    await achieveStep(skill.id, step.id, step.target_value);
    await saveBodyMetric(localDay(), { weight_kg: 78.5, body_fat_pct: 17, steps: 9200 });
  });

  it('δείχνει το πραγματικό υψόμετρο και πόσα έδωσε η σημερινή', async () => {
    const { altitudeM, days } = await getAscent();
    renderAt('/', <DashboardPage />);
    expect(await screen.findByText(`${altitudeM} m`)).toBeTruthy();
    const today = days.find((d) => d.day === localDay())!;
    expect(await screen.findByText(`+${Math.floor(today.points / 10)} m today`)).toBeTruthy();
    expect(screen.getByRole('link', { name: en.today.see })).toBeTruthy();
    expect(screen.getByText(`+${Math.floor(today.points / 10)}`)).toBeTruthy();
  });

  it('τα στατιστικά φαίνονται μόνο σε όποιον τα διάλεξε', async () => {
    const page = renderAt('/', <DashboardPage />);
    expect(await screen.findByText('Back Lever')).toBeTruthy();
    expect(await screen.findByText('Back Squat')).toBeTruthy();
    expect(screen.queryByText(en.dashboard.consistency)).toBeNull();
    page.unmount();

    const cards = ['consistency', 'volume', 'body'].map((key) => ({ key, visible: true }));
    await updateSettings({ dashboard_cards: cards });
    renderAt('/', <DashboardPage />);
    expect(await screen.findByText(en.dashboard.consistency)).toBeTruthy();
    expect(await screen.findByText(en.dashboard.weeklyVolume)).toBeTruthy();
    expect(await screen.findByText(/78\.5 kg/)).toBeTruthy();
  });
});
