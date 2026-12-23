import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderAt, testAccount } from '@/test/render';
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

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  auth.logout.mockReset().mockResolvedValue(undefined);
  auth.deleteAccount.mockReset().mockResolvedValue(undefined);
  renderAt('/settings/account', <LeaveCard account={testAccount()} />);
});

describe('αποσύνδεση', () => {
  it('με εκκρεμείς αλλαγές ρωτά, και προσφέρει αντίγραφο', async () => {
    auth.logout.mockRejectedValueOnce(new auth.UnsyncedChangesError(3));
    click('Log out');
    expect((await screen.findByRole('alert')).textContent).toContain('3 changes');
    expect(screen.getByRole('button', { name: 'Download my data' })).toBeTruthy();

    click('Log out anyway');
    await waitFor(() => expect(auth.logout).toHaveBeenLastCalledWith({ force: true }));
  });

  it('η ακύρωση δεν αποσυνδέει', async () => {
    auth.logout.mockRejectedValueOnce(new auth.UnsyncedChangesError(1));
    click('Log out');
    await screen.findByRole('alert');
    click('Cancel');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
});

describe('διαγραφή', () => {
  it('ανοίγει μόνο με το σωστό email', async () => {
    click('Delete account');
    const button = screen.getByRole('button', { name: 'Delete forever' }) as HTMLButtonElement;
    const field = screen.getByLabelText('Type your email to confirm');
    fireEvent.change(field, { target: { value: 'other@example.com' } });
    expect(button.disabled).toBe(true);

    fireEvent.change(field, { target: { value: ' User@Example.com ' } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(auth.deleteAccount).toHaveBeenCalledWith('User@Example.com'));
  });
});
