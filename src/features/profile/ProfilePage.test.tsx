import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import en from '@/i18n/en.json';
import { api, ApiError, readStoredAuth } from '@/lib/api/client';
import { endWorkout, getCurrentProfile, startWorkout } from '@/lib/db/queries';
import { db } from '@/lib/db/schema';
import { setCurrentUserId } from '@/lib/db/session';
import { createMemoryStorage } from '@/test/fakeServer';
import { myProfile, signedInAs } from '@/test/people';
import { renderAt, testAccount } from '@/test/render';
import { ProfilePage } from './ProfilePage';

beforeEach(async () => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  setCurrentUserId('acc-1');
  await db.workouts.clear();
  await db.users.put({ id: 'acc-1', display_name: 'Me', email: null } as never);
  signedInAs(testAccount({ username: 'me_', display_name: 'Me' }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = () => renderAt('/me', <ToastProvider><ProfilePage /></ToastProvider>);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

describe('το προφίλ μου', () => {
  it('ένα όνομα παντού: στον server, στον λογαριασμό και στον χαιρετισμό της συσκευής', async () => {
    vi.spyOn(api, 'myProfile').mockResolvedValue(myProfile());
    const save = vi
      .spyOn(api, 'updateProfile')
      .mockResolvedValue(myProfile({ display_name: 'Νίκη Παπά' }));
    open();
    fireEvent.click((await screen.findAllByRole('button', { name: en.common.edit }))[0]!);
    await screen.findByLabelText(en.profile.name);
    type(en.profile.name, 'Νίκη Παπά');
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    // Μόνο ό,τι άλλαξε, ώστε δύο συσκευές να μη σβήνουν η μία την άλλη.
    await waitFor(() => expect(save).toHaveBeenCalledWith({ display_name: 'Νίκη Παπά' }));
    expect(await screen.findByText(en.profile.saved)).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Νίκη Παπά' })).toBeTruthy();
    expect(readStoredAuth()?.account.display_name).toBe('Νίκη Παπά');
    expect((await getCurrentProfile())?.display_name).toBe('Νίκη Παπά');
  });

  it('προτείνει username και εξηγεί όποιο δεν γίνεται', async () => {
    vi.spyOn(api, 'myProfile').mockResolvedValue(myProfile({ username: null, display_name: 'Νίκη Παπά' }));
    const save = vi.spyOn(api, 'updateProfile').mockRejectedValue(new ApiError(409, 'username_taken', 'x'));
    open();
    fireEvent.click((await screen.findAllByRole('button', { name: en.common.edit }))[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Use niki_papa' }));
    expect(field(en.profile.username).value).toBe('niki_papa');
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.errors.username_taken);
    expect(save).toHaveBeenCalledWith({ username: 'niki_papa' });
  });

  it('για να σε βλέπουν όλοι χρειάζεται username', async () => {
    vi.spyOn(api, 'myProfile').mockResolvedValue(myProfile({ username: null, display_name: null }));
    const save = vi.spyOn(api, 'updateProfile');
    open();
    fireEvent.click((await screen.findAllByRole('button', { name: en.common.edit }))[0]!);
    fireEvent.click(await screen.findByRole('radio', { name: en.profile.everyone }));
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.profile.openNeedsUsername);
    expect(save).not.toHaveBeenCalled();
  });

  it('λέει από πού βγήκαν τα μέτρα', async () => {
    vi.spyOn(api, 'myProfile').mockResolvedValue(myProfile());
    const w = await startWorkout('strength');
    await endWorkout(w.id);
    open();
    expect(await screen.findByText(en.ascent.source)).toBeTruthy();
    expect(screen.getByText(/^1 workout/).textContent).toBe('1 workout · 10 m');
    expect(screen.getByRole('img', { name: 'Lycabettus, not yet' })).toBeTruthy();
  });

  it('εξηγεί τι αφαίρεσε ο διαχειριστής, μέχρι να το διαβάσει', async () => {
    const at = '2026-12-20T10:00:00Z';
    vi.spyOn(api, 'myProfile').mockResolvedValue(myProfile({ moderation: { at, reason: 'nudity' } }));
    const save = vi.spyOn(api, 'updateProfile').mockResolvedValue(myProfile());
    open();
    expect(await screen.findByText(en.profile.moderatedTitle)).toBeTruthy();
    expect(screen.getByText(/Reason: Nudity/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.profile.moderatedSeen }));
    await waitFor(() => expect(screen.queryByText(en.profile.moderatedTitle)).toBeNull());
    expect(save).toHaveBeenCalledWith({ moderation_seen: true });
  });

  it('χωρίς σύνδεση ανοίγει με όσα ξέρει η συσκευή', async () => {
    vi.spyOn(api, 'myProfile').mockRejectedValue(new Error('offline'));
    open();
    expect(await screen.findByRole('heading', { name: 'Me' })).toBeTruthy();
    expect(screen.getByText('@me_')).toBeTruthy();
  });
});
