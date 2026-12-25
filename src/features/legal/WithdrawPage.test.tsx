import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { api, ApiError } from '@/lib/api/client';
import type { WithdrawalReceipt } from '@/lib/api/types';
import { renderAt } from '@/test/render';
import { WithdrawPage } from './WithdrawPage';

const RECEIPT: WithdrawalReceipt = {
  id: 'W-1234ABCD',
  name: 'Anna Papa',
  email: 'anna@example.com',
  plan: 'lifetime',
  created_at: '2026-12-23T09:05:07.000Z',
  emailed: true,
};

afterEach(() => vi.restoreAllMocks());

function send() {
  renderAt('/withdraw', <WithdrawPage />);
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Anna Papa' } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'anna@example.com' } });
  fireEvent.click(screen.getByLabelText('Lifetime plan'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));
}

describe('υπαναχώρηση', () => {
  it('στέλνει τη δήλωση και δείχνει βεβαίωση με αριθμό', async () => {
    const withdraw = vi.spyOn(api, 'withdraw').mockResolvedValue(RECEIPT);
    send();
    expect(await screen.findByText('W-1234ABCD')).toBeTruthy();
    expect(screen.getByText('We sent this receipt to anna@example.com.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download receipt' })).toBeTruthy();
    expect(withdraw).toHaveBeenCalledWith({
      name: 'Anna Papa',
      email: 'anna@example.com',
      plan: 'lifetime',
      lang: 'en',
    });
  });

  it('λέει ότι η συνδρομή σταμάτησε μόνο όταν υπήρχε', async () => {
    const withdraw = vi.spyOn(api, 'withdraw');
    withdraw.mockResolvedValueOnce({ ...RECEIPT, plan: 'monthly', subscription_stopped: true });
    send();
    expect(await screen.findByText(/subscription will not charge you again/)).toBeTruthy();
    cleanup();
    withdraw.mockResolvedValueOnce({ ...RECEIPT, subscription_stopped: false });
    send();
    await screen.findByText('W-1234ABCD');
    expect(screen.queryByText(/will not charge you again/)).toBeNull();
  });

  it('λέει καθαρά όταν το email δεν έφυγε', async () => {
    vi.spyOn(api, 'withdraw').mockResolvedValue({ ...RECEIPT, emailed: false });
    send();
    expect(await screen.findByText(/withdrawal counts all the same/)).toBeTruthy();
  });

  it('σε σφάλμα κρατά ό,τι έγραψε ο χρήστης', async () => {
    vi.spyOn(api, 'withdraw').mockRejectedValue(new ApiError(400, 'invalid_name', 'x'));
    send();
    expect((await screen.findByRole('alert')).textContent).toBe('Enter your full name.');
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Anna Papa');
  });
});
