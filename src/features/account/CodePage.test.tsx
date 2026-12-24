import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { api, ApiError } from '@/lib/api/client';
import type { Account, Offer } from '@/lib/api/types';
import { createMemoryStorage } from '@/test/fakeServer';
import { renderAt, testAccount } from '@/test/render';
import { CodePage } from './CodePage';

const PAGE = (
  <Routes>
    <Route path="/code/:code" element={<CodePage />} />
  </Routes>
);

let account: Account | null;
vi.mock('@/lib/api/session', async (original) => ({
  ...(await original<object>()),
  useAccount: () => account,
}));

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  account = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (offer: Offer) => {
  vi.spyOn(api, 'codeOffer').mockResolvedValue(offer);
  renderAt('/code/ANB-7K4PX-Q2M9D', PAGE);
};

describe('σύνδεσμος με κωδικό', () => {
  it.each<[Offer, string]>([
    [{ kind: 'open' }, 'Free, with no end date'],
    [{ kind: 'days', days: 30 }, 'Free for 30 days'],
    [{ kind: 'until', until: '2027-06-30T20:59:59Z' }, 'Free until Jun 30, 2027'],
    [{ kind: 'discount', percent: 30, every_payment: false }, '30% off the first payment'],
  ])('λέει τι δίνει πριν ζητήσει λογαριασμό: %j', async (offer, title) => {
    open(offer);
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    const join = screen.getByRole('link', { name: 'Continue with an account' });
    expect(join.getAttribute('href')).toBe('/login?next=%2Fcode%2FANB-7K4PX-Q2M9D');
  });

  it('με λογαριασμό χρησιμοποιείται με ένα πάτημα, και το λάθος φαίνεται εκεί', async () => {
    account = testAccount();
    const redeem = vi
      .spyOn(api, 'redeemCode')
      .mockRejectedValue(new ApiError(409, 'subscription_active', ''));
    open({ kind: 'open' });
    fireEvent.click(await screen.findByRole('button', { name: 'Use the code' }));
    await waitFor(() => expect(redeem).toHaveBeenCalledWith('ANB-7K4PX-Q2M9D'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/subscription that renews/);
  });

  it('κωδικός που δεν ισχύει το λέει, χωρίς κουμπί χρήσης', async () => {
    vi.spyOn(api, 'codeOffer').mockRejectedValue(new ApiError(400, 'invalid_code', ''));
    renderAt('/code/ANB-00000-00000', PAGE);
    expect(await screen.findByText(/isn't valid or has already been used/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
