import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { db } from '@/lib/db';
import { bootstrapDB } from '@/lib/db/bootstrap';
import { getCurrentUserId, resetSession } from '@/lib/db/session';
import { hasOnboarded } from '@/lib/onboarding';
import { hasSafetyAck } from '@/lib/safety';
import { createMemoryStorage } from '@/test/fakeServer';
import { renderAt } from '@/test/render';
import { OnboardingOverlay } from './OnboardingOverlay';

const onDone = vi.fn();

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  vi.stubGlobal('localStorage', createMemoryStorage());
  resetSession();
  await bootstrapDB();
  onDone.mockReset();
  renderAt('/', <OnboardingOverlay onDone={onDone} />);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const settings = () => db.app_settings.where('user_id').equals(getCurrentUserId()).first();
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('πρώτο στήσιμο', () => {
  it('με ένα πάτημα ξεκινά άδειο, σε κιλά, με δεκτή τη σημείωση ασφάλειας', async () => {
    expect(screen.getByRole('dialog', { name: 'Set up your log' })).toBeTruthy();
    expect(screen.getByText(/not medical advice/)).toBeTruthy();
    expect(hasSafetyAck()).toBe(false);

    choose('I understand, start');

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(hasOnboarded()).toBe(true);
    expect(hasSafetyAck()).toBe(true);
    expect((await settings())?.weight_unit).toBe('kg');
    expect(await db.programs.count()).toBe(0);
  });

  it('γράφει τη μονάδα και φτιάχνει το πρόγραμμα που διάλεξε', async () => {
    choose('lb');
    choose(/^Upper/);
    choose('I understand, start');

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect((await settings())?.weight_unit).toBe('lb');
    const programs = await db.programs.toArray();
    expect(programs).toHaveLength(1);
    const exercises = await db.program_exercises.where('program_id').equals(programs[0]!.id).count();
    expect(exercises).toBeGreaterThan(0);
  });

  it('αν χαλάσει η βάση, δεν αφήνει κανέναν έξω από την εφαρμογή', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(db.app_settings, 'update').mockRejectedValue(new Error('disk full'));
    vi.spyOn(db.app_settings, 'put').mockRejectedValue(new Error('disk full'));
    choose('I understand, start');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    vi.restoreAllMocks();
  });
});
