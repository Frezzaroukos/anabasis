import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { api, ApiError } from '@/lib/api/client';
import type { Access } from '@/lib/api/types';
import { billingConfig, createMemoryStorage } from '@/test/fakeServer';
import { renderAt, testAccount } from '@/test/render';
import { PlanPicker } from './PlanPicker';

const originalLocation = window.location;

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  // @ts-expect-error -- ελέγχουμε πού θα πήγαινε ο browser
  delete window.location;
  window.location = { ...originalLocation, assign: vi.fn() } as unknown as Location;
});

afterEach(() => {
  window.location = originalLocation;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(config = billingConfig(), access?: Access) {
  vi.spyOn(api, 'billingConfig').mockResolvedValue(config);
  renderAt('/plans', <PlanPicker account={testAccount(access && { access })} />);
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
}
const choices = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('ποια πλάνα προσφέρονται', () => {
  it('όσο υπάρχουν θέσεις, το «για πάντα» έχει μόνο τη χαμηλή τιμή και λέει την επόμενη', async () => {
    await open();
    expect(choices()).toEqual(['Choose monthly', 'Choose lifetime']);
    expect(screen.getByText('€40')).toBeTruthy();
    expect(screen.getByText(/Then it goes to €80/)).toBeTruthy();
    expect(screen.getByText(/^€9/).textContent).toBe('€9 / month');
    // 250 στις 250 δεν είναι είδηση.
    expect(screen.queryByText(/left at this price/)).toBeNull();
  });

  it('λέει πόσες θέσεις μένουν μόνο όταν τελειώνουν', async () => {
    await open(billingConfig({ remaining: 7 }));
    expect(screen.getByText('7 left at this price')).toBeTruthy();
  });

  it('όταν τελειώσουν οι θέσεις δείχνει την κανονική τιμή', async () => {
    await open(billingConfig({ remaining: 0 }));
    expect(screen.getByText('€80')).toBeTruthy();
    expect(screen.queryByText('€40')).toBeNull();
  });

  it('δεν ξαναπουλά μηνιαία σε όποιον την έχει', async () => {
    await open(billingConfig(), { allowed: true, level: 'pro', until: null });
    expect(choices()).toEqual(['Choose lifetime']);
  });
});

describe('αγορά', () => {
  it('ανοίγει το Stripe και θυμάται ότι περιμένει πληρωμή', async () => {
    const checkout = vi
      .spyOn(api, 'billingCheckout')
      .mockResolvedValue({ url: 'https://checkout.example/1' });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose monthly' }));

    await waitFor(() =>
      expect(window.location.assign).toHaveBeenCalledWith('https://checkout.example/1'),
    );
    expect(checkout).toHaveBeenCalledWith('monthly');
    expect(localStorage.getItem('anabasis.checkout')).not.toBeNull();
  });

  it('εξηγεί την αποτυχία και αφήνει νέα προσπάθεια', async () => {
    vi.spyOn(api, 'billingCheckout').mockRejectedValue(new ApiError(409, 'founding_sold_out', 'x'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose lifetime' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/founding price is gone/);
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(localStorage.getItem('anabasis.checkout')).toBeNull();
    expect((screen.getByRole('button', { name: 'Choose monthly' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('χωρίς server δείχνει κουμπί για νέα προσπάθεια, όχι κενή σελίδα', async () => {
    vi.spyOn(api, 'billingConfig').mockRejectedValue(new Error('x'));
    renderAt('/plans', <PlanPicker account={testAccount()} />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
