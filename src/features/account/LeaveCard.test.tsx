import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '@/lib/api/client';
import { renderAt, testAccount } from '@/test/render';
import en from '@/i18n/en.json';
import { LeaveCard } from './LeaveCard';

const auth = vi.hoisted(() => {
  class UnsyncedChangesError extends Error {
    constructor(readonly pending: number) {
      super();
    }
  }
  return { logout: vi.fn(), deleteAccount: vi.fn(), UnsyncedChangesError };
});
vi.mock('@/lib/api/auth', () => auth);
const confirmStart = vi.spyOn(api, 'confirmStart');

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  auth.logout.mockReset().mockResolvedValue(undefined);
  auth.deleteAccount.mockReset().mockResolvedValue(undefined);
  confirmStart.mockReset().mockResolvedValue({ request_id: 'ask-1', resend_in: 60 });
});
const open = (account = testAccount()) =>
  renderAt('/settings/account', <LeaveCard account={account} />);

describe('αποσύνδεση', () => {
  it('με εκκρεμείς αλλαγές ρωτά, και προσφέρει αντίγραφο', async () => {
    open();
    auth.logout.mockRejectedValueOnce(new auth.UnsyncedChangesError(3));
    click('Log out');
    expect((await screen.findByRole('alert')).textContent).toContain('3 changes');
    expect(screen.getByRole('button', { name: 'Download my data' })).toBeTruthy();

    click('Log out anyway');
    await waitFor(() => expect(auth.logout).toHaveBeenLastCalledWith({ force: true }));
  });

  it('η ακύρωση δεν αποσυνδέει', async () => {
    open();
    auth.logout.mockRejectedValueOnce(new auth.UnsyncedChangesError(1));
    click('Log out');
    await screen.findByRole('alert');
    click('Cancel');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});

describe('διαγραφή', () => {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('θέλει το σωστό email και τον κωδικό πρόσβασης', async () => {
    open(testAccount({ password_set: true }));
    click('Delete account');
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete forever' });
    type('Type your email to confirm', 'other@example.com');
    expect(button.disabled).toBe(true);

    type('Type your email to confirm', ' User@Example.com ');
    expect(button.disabled).toBe(false);
    type('Current password', 'secret-word');
    fireEvent.click(button);
    await waitFor(() =>
      expect(auth.deleteAccount).toHaveBeenCalledWith('User@Example.com', {
        password: 'secret-word',
      }),
    );
  });

  it('χωρίς κωδικό πρόσβασης, ή αν τον ξέχασε, στέλνει κωδικό στο email του', async () => {
    open(testAccount({ password_set: true }));
    click('Delete account');
    type('Type your email to confirm', 'user@example.com');
    click("I don't remember it, email me a code");
    expect(screen.queryByLabelText('Current password')).toBeNull();

    // Κωδικός που δεν ζητήθηκε από εδώ δεν μετρά.
    type('Code from your email', '123456');
    fireEvent.submit(screen.getByLabelText('Code from your email').closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toContain('Enter the code');
    expect(auth.deleteAccount).not.toHaveBeenCalled();

    click('Send code');
    expect(await screen.findByText('We sent it to user@example.com. It works for 10 minutes.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Again in/ }).disabled).toBe(true);
    type('Code from your email', '654 321');
    click('Delete forever');
    await waitFor(() =>
      expect(auth.deleteAccount).toHaveBeenCalledWith('user@example.com', {
        code: '654321',
        request_id: 'ask-1',
      }),
    );
  });

  it('αν το email δεν φύγει, το λέει δίπλα στο κουμπί', async () => {
    confirmStart.mockRejectedValue(new ApiError(502, 'email_send_failed', 'x'));
    open();
    click('Delete account');
    click('Send code');
    expect((await screen.findByRole('alert')).textContent).toBe(en.errors.email_send_failed);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send code' }).disabled).toBe(false);
  });
});
