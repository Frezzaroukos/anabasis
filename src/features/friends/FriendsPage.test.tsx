import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/components/ui/toast';
import en from '@/i18n/en.json';
import { api, ApiError } from '@/lib/api/client';
import { db } from '@/lib/db/schema';
import { setCurrentUserId } from '@/lib/db/session';
import { createMemoryStorage } from '@/test/fakeServer';
import { chooseAction } from '@/test/menu';
import { person, signedInAs } from '@/test/people';
import { renderAt, testAccount } from '@/test/render';
import { FriendsPage } from './FriendsPage';
import { InvitePage } from './InvitePage';
import { PersonPage } from './PersonPage';

const notFound = () => new ApiError(404, 'not_found', 'x');

beforeEach(async () => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  setCurrentUserId('acc-1');
  await db.friends_cache.clear();
  signedInAs(testAccount({ display_name: 'Me' }));
  vi.spyOn(api, 'publishStats').mockResolvedValue({});
  vi.spyOn(api, 'blockedPeople').mockResolvedValue([]);
  vi.spyOn(api, 'myInvite').mockResolvedValue({ token: 'abc123' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = () =>
  renderAt('/friends', <ToastProvider><FriendsPage /></ToastProvider>);

describe('φίλοι', () => {
  it('χωρίς φίλους καλεί έναν, με QR και σύνδεσμο', async () => {
    vi.spyOn(api, 'friends').mockResolvedValue([]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: en.friends.inviteFirst }));
    const qr = await screen.findByRole('img', { name: en.friends.qrLabel });
    await waitFor(() => expect(qr.querySelector('svg')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: en.friends.copyLink }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/i/abc123`),
    );
    expect(await screen.findByText(en.friends.linkCopied)).toBeTruthy();
  });

  it('κατάταξη στο σύνολο ή στην εβδομάδα, με εμένα μέσα', async () => {
    vi.spyOn(api, 'friends').mockResolvedValue([
      person('high', { altitude_m: 900, week_m: 1 }),
      person('busy', { altitude_m: 300, week_m: 80 }),
    ]);
    open();
    await screen.findByRole('button', { name: /@high/ });
    const order = () => within(screen.getAllByRole('list')[0]!).getAllByRole('listitem').map((li) => /@?(high|busy|Me)/.exec(li.textContent!)![1]);
    await waitFor(() => expect(order()).toEqual(['high', 'busy', 'Me']));
    fireEvent.click(screen.getByRole('radio', { name: en.friends.thisWeek }));
    expect(order()).toEqual(['busy', 'high', 'Me']);
    expect(screen.getByText('+80 m')).toBeTruthy();
  });

  it('αποδέχεται αίτημα και ζητά με username', async () => {
    const list = vi.spyOn(api, 'friends').mockResolvedValue([person('sofia', { friendship: 'in' })]);
    const accept = vi.spyOn(api, 'acceptFriend').mockResolvedValue();
    const ask = vi.spyOn(api, 'askFriend').mockRejectedValueOnce(notFound());
    vi.spyOn(api, 'searchPeople').mockResolvedValue([]);
    open();
    expect(await screen.findByText(en.friends.waitingTitle)).toBeTruthy();
    list.mockResolvedValue([person('sofia')]);
    fireEvent.click(screen.getByRole('button', { name: en.friends.accept }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('sofia'));
    await waitFor(() => expect(screen.queryByText(en.friends.waitingTitle)).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: en.friends.add }));
    const field = await screen.findByLabelText(en.friends.byUsername);
    fireEvent.change(field, { target: { value: 'nobody' } });
    fireEvent.click(screen.getByRole('button', { name: en.friends.ask }));
    expect(await screen.findByText('Nobody found with the name nobody.')).toBeTruthy();
    ask.mockResolvedValue({ status: 'pending' });
    fireEvent.click(screen.getByRole('button', { name: en.friends.ask }));
    expect(await screen.findByText('Request sent to nobody.')).toBeTruthy();
  });

  it('αποκλείει μόνο αφού ρωτήσει', async () => {
    const list = vi.spyOn(api, 'friends').mockResolvedValue([person('petros')]);
    const block = vi.spyOn(api, 'block').mockResolvedValue();
    open();
    fireEvent.click(await screen.findByRole('button', { name: /@petros/ }));
    await chooseAction('@petros', en.friends.block);
    const confirm = await screen.findByRole('dialog', { name: 'Block @petros?' });
    expect(block).not.toHaveBeenCalled();
    list.mockResolvedValue([]);
    fireEvent.click(within(confirm).getByRole('button', { name: en.friends.block }));
    await waitFor(() => expect(block).toHaveBeenCalledWith('petros'));
    expect(await screen.findByText(en.friends.aloneTitle)).toBeTruthy();
  });

  it('η αναφορά θέλει λόγο', async () => {
    vi.spyOn(api, 'friends').mockResolvedValue([person('petros')]);
    const report = vi.spyOn(api, 'report').mockResolvedValue();
    open();
    fireEvent.click(await screen.findByRole('button', { name: /@petros/ }));
    await chooseAction('@petros', en.friends.report);
    const send = await screen.findByRole<HTMLButtonElement>('button', { name: en.friends.sendReport });
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: en.friends.reasons.spam }));
    fireEvent.click(send);
    await waitFor(() => expect(report).toHaveBeenCalledWith('petros', 'spam', ''));
    expect(await screen.findByText(en.friends.reported)).toBeTruthy();
  });
});

describe('πρόσκληση', () => {
  const invite = () =>
    renderAt('/i/abc', <Routes><Route path="/i/:token" element={<InvitePage />} /><Route path="*" element={null} /></Routes>);
  const host = { username: 'niki', display_name: 'Νίκη', avatar_url: null, altitude_m: 640 };

  it('δείχνει ποιος καλεί και σας κάνει φίλους με ένα πάτημα', async () => {
    vi.spyOn(api, 'invitePreview').mockResolvedValue(host);
    vi.spyOn(api, 'friends').mockResolvedValue([]);
    const accept = vi.spyOn(api, 'acceptInvite').mockResolvedValue();
    invite();
    expect(await screen.findByRole('heading', { name: /Νίκη/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.friends.climbTogether }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/friends'));
    expect(accept).toHaveBeenCalledWith('abc');
  });

  it('χωρίς λογαριασμό στέλνει στην εγγραφή και γυρίζει εδώ', async () => {
    signedInAs(null);
    const preview = vi.spyOn(api, 'invitePreview').mockResolvedValue(host);
    const page = invite();
    const link = await screen.findByRole('link', { name: en.friends.joinAndClimb });
    expect(link.getAttribute('href')).toBe('/login?next=%2Fi%2Fabc');
    page.unmount();

    preview.mockRejectedValue(notFound());
    invite();
    expect(await screen.findByRole('link', { name: en.login.signIn })).toBeTruthy();
  });

  it('εξηγεί παλιό σύνδεσμο και δικό του σύνδεσμο', async () => {
    const preview = vi.spyOn(api, 'invitePreview').mockRejectedValue(notFound());
    const page = invite();
    expect(await screen.findByRole('heading', { level: 1, name: en.friends.inviteGone })).toBeTruthy();
    page.unmount();
    preview.mockResolvedValue(host);
    vi.spyOn(api, 'acceptInvite').mockRejectedValue(new ApiError(409, 'own_invite', ''));
    invite();
    fireEvent.click(await screen.findByRole('button', { name: en.friends.climbTogether }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.errors.own_invite);
  });
});

describe('προφίλ άλλου', () => {
  const visit = () =>
    renderAt('/u/petros', <ToastProvider><Routes><Route path="/u/:username" element={<PersonPage />} /></Routes></ToastProvider>);

  it('δείχνει ό,τι μοιράζεται και αφήνει να του ζητήσεις φιλία', async () => {
    vi.spyOn(api, 'person').mockResolvedValue(
      person('petros', { friendship: null, bio: 'Planche', altitude_m: 1190, badges: ['ten-sessions'] }),
    );
    vi.spyOn(api, 'friends').mockResolvedValue([]);
    const ask = vi.spyOn(api, 'askFriend').mockResolvedValue({ status: 'pending' });
    visit();
    expect(await screen.findByText('1190 m')).toBeTruthy();
    expect(screen.getByText('Planche')).toBeTruthy();
    expect(screen.getByText(en.gami.badge.tenSessions.name)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.friends.add }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith('petros'));
  });

  it('χωρίς σύνδεση ζητά το δημόσιο, και το κλειστό δεν λέει αν υπάρχει', async () => {
    signedInAs(null);
    const open = vi.spyOn(api, 'publicPerson').mockRejectedValue(notFound());
    visit();
    expect(await screen.findByText(en.friends.privateProfile)).toBeTruthy();
    expect(open).toHaveBeenCalledWith('petros');
  });
});
