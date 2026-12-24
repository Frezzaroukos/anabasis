import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import en from '@/i18n/en.json';
import { api, ApiError, readStoredAuth } from '@/lib/api/client';
import type { Account } from '@/lib/api/types';
import { createMemoryStorage } from '@/test/fakeServer';
import { signedInAs } from '@/test/people';
import { renderAt, testAccount } from '@/test/render';
import { SignInCard } from './SignInCard';

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(account: Account) {
  signedInAs(account);
  renderAt('/settings/account', <ToastProvider><SignInCard account={account} /></ToastProvider>);
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('κωδικός', () => {
  it('αλλάζει με τον τωρινό', async () => {
    const change = vi.spyOn(api, 'changePassword').mockResolvedValue();
    vi.spyOn(api, 'me').mockResolvedValue(testAccount({ password_set: true }));
    open(testAccount({ password_set: true }));
    press(en.account.changePassword);
    type(en.account.currentPassword, 'the-old-one');
    type(en.account.newPassword, 'short');
    press(en.common.save);
    expect((await screen.findByRole('alert')).textContent).toBe(en.errors.weak_password);
    expect(change).not.toHaveBeenCalled();

    type(en.account.newPassword, 'a-much-longer-one');
    press(en.common.save);
    await waitFor(() => expect(change).toHaveBeenCalledWith('the-old-one', 'a-much-longer-one'));
    expect(await screen.findByText(en.account.passwordSaved)).toBeTruthy();
    expect(screen.queryByLabelText(en.account.newPassword)).toBeNull();
  });

  it('όποιος μπαίνει με email ή Google βάζει έναν χωρίς να ξέρει τίποτα παλιό', async () => {
    const set = vi.spyOn(api, 'setPassword').mockResolvedValue();
    vi.spyOn(api, 'confirmStart').mockResolvedValue({ request_id: 'ask-1', resend_in: 60 });
    vi.spyOn(api, 'me').mockResolvedValue(testAccount({ password_set: true }));
    open(testAccount());
    press(en.account.setPassword);
    expect(screen.queryByLabelText(en.account.currentPassword)).toBeNull();
    type(en.account.newPassword, 'a-much-longer-one');
    press(en.account.proof.send);
    await screen.findByText(/We sent it to user@example.com/);
    type(en.account.proof.code, '123456');
    press(en.common.save);
    const proof = { code: '123456', request_id: 'ask-1' };
    await waitFor(() => expect(set).toHaveBeenCalledWith('a-much-longer-one', proof));
  });
});

describe('email', () => {
  it('αλλάζει μόνο αφού γραφτεί ο κωδικός που πήγε στη νέα διεύθυνση', async () => {
    const start = vi.spyOn(api, 'changeEmailStart').mockResolvedValue({ request_id: 'ask-2', resend_in: 60 });
    const verify = vi
      .spyOn(api, 'changeEmailVerify')
      .mockRejectedValueOnce(new ApiError(400, 'wrong_code', 'x'))
      .mockResolvedValue(testAccount({ email: 'new@example.com' }));
    open(testAccount({ password_set: true }));
    press(en.account.changeEmail);
    type(en.account.newEmail, 'new@example.com');
    type(en.account.currentPassword, 'secret-word');
    press(en.account.sendCode);
    await screen.findByLabelText(en.account.emailCode);
    expect(start).toHaveBeenCalledWith('new@example.com', { password: 'secret-word' }, 'en');

    type(en.account.emailCode, '111111');
    press(en.account.confirmChange);
    expect((await screen.findByRole('alert')).textContent).toBe(en.errors.wrong_code);
    expect(readStoredAuth()?.account.email).toBe('user@example.com');

    type(en.account.emailCode, '222222');
    press(en.account.confirmChange);
    await waitFor(() => expect(readStoredAuth()?.account.email).toBe('new@example.com'));
    expect(verify).toHaveBeenLastCalledWith('new@example.com', '222222', 'ask-2');
  });
});
