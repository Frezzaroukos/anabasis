import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import en from '@/i18n/en.json';
import { api, ApiError } from '@/lib/api/client';
import type { Access, Discount } from '@/lib/api/types';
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

async function open(config = billingConfig(), access?: Access, discount?: Discount) {
  vi.spyOn(api, 'billingConfig').mockResolvedValue(config);
  renderAt('/plans', <PlanPicker account={testAccount({ ...(access && { access }), discount })} />);
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
}
const choices = () =>
  screen.getAllByRole<HTMLInputElement>('radio').map((radio) => radio.value);
const pay = () => screen.getByRole<HTMLButtonElement>('button', { name: en.plans.continue });

describe('ποια πακέτα προσφέρονται', () => {
  it('όσο υπάρχουν θέσεις, το «για πάντα» έχει μόνο τη χαμηλή τιμή και δεν ανακοινώνει άλλη', async () => {
    await open();
    expect(choices()).toEqual(['monthly', 'yearly', 'founding']);
    expect(screen.getByText('€40')).toBeTruthy();
    expect(screen.queryByText(/€80/)).toBeNull();
    // 250 στις 250 δεν είναι είδηση.
    expect(screen.queryByText(/left at this price/)).toBeNull();
  });

  it('το ετήσιο λέει πόσο βγαίνει ο μήνας και πόσα γλιτώνεις', async () => {
    await open();
    const text = '€2.50 a month. 50% less than monthly. Renews every year until you cancel.';
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('λέει πόσες θέσεις μένουν μόνο όταν τελειώνουν', async () => {
    await open(billingConfig({ remaining: 7 }));
    expect(screen.getByText('7 left at this price')).toBeTruthy();
  });

  it('όταν τελειώσουν οι θέσεις δείχνει την κανονική τιμή', async () => {
    await open(billingConfig({ remaining: 0 }));
    expect(choices()).toEqual(['monthly', 'yearly', 'standard']);
    expect(screen.queryByText('€40')).toBeNull();
  });

  it('όποιος έχει συνδρομή βλέπει μόνο το «για πάντα»', async () => {
    await open(billingConfig(), { allowed: true, level: 'pro', until: null });
    expect(choices()).toEqual(['founding']);
  });

  it('με έκπτωση φαίνεται τι θα χρεωθεί τώρα και τι μετά', async () => {
    await open(billingConfig(), undefined, { percent: 30, every_payment: false });
    expect(screen.getByText('30% off the first payment')).toBeTruthy();
    expect(screen.getByText('€28')).toBeTruthy();
    expect(screen.getByText('€40').tagName).toBe('S');
    expect(screen.getAllByText(/^On the first payment. Then €/)).toHaveLength(2);
  });

  it('πριν ανοίξουν οι συνδρομές φαίνονται οι τιμές αλλά δεν αγοράζει κανείς', async () => {
    await open({ ...billingConfig(), enabled: false });
    expect(screen.getByText('€40')).toBeTruthy();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('τι θα χρεωθεί, γραμμένο πάνω από το κουμπί', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const trial = (days: number): Access => ({ allowed: true, level: 'trial', until: inDays(days) });
  const summary = () => screen.getByText(/Final price, all taxes included/).textContent;

  it('μέσα στη δοκιμή λέει πότε γίνεται η πρώτη χρέωση και ότι ανανεώνεται', async () => {
    await open(billingConfig(), trial(10));
    expect(summary()).toMatch(/^The first charge, €30, is on .+, when your free days end\. Then €30 every year/);
    fireEvent.click(screen.getByRole('radio', { name: /^Month/ }));
    expect(summary()).toMatch(/The first charge, €5, .+ Then €5 every month until you cancel/);
  });

  it('με μία μέρα δοκιμής ή χωρίς δοκιμή χρεώνεται σήμερα, όπως κάνει και ο server', async () => {
    await open(billingConfig(), trial(1));
    expect(summary()).toMatch(/^You pay €30 today\. Then €30 every year/);
  });

  it('το «για πάντα» λέει ότι δεν ανανεώνεται τίποτα', async () => {
    await open(billingConfig(), trial(10));
    fireEvent.click(screen.getByRole('radio', { name: /^Forever|^Lifetime/ }));
    expect(summary()).toMatch(/^You pay €40 once\. Nothing renews\./);
  });

  it('η έκπτωση της πρώτης πληρωμής δεν φαίνεται να ισχύει και στις επόμενες', async () => {
    await open(billingConfig(), trial(1), { percent: 50, every_payment: false });
    expect(summary()).toMatch(/^You pay €15 today\. Then €30 every year/);
  });

  it('η έκπτωση σε κάθε πληρωμή ισχύει και στις επόμενες', async () => {
    await open(billingConfig(), trial(1), { percent: 50, every_payment: true });
    expect(summary()).toMatch(/^You pay €15 today\. Then €15 every year/);
  });

  it('γράφει ποιος πουλά, και τίποτα όσο δεν το ξέρει', async () => {
    const seller = { name: 'Δοκιμή', address: 'Οδός 1', phone: '2831', vat: '123456783', gemi: '7' };
    await open({ ...billingConfig(), seller });
    expect(screen.getByText(/^Seller: Δοκιμή, Οδός 1\. Phone 2831, VAT number 123456783/)).toBeTruthy();
  });
});

describe('αγορά', () => {
  it('ανοίγει το Stripe με αυτό που διάλεξε και θυμάται ότι περιμένει πληρωμή', async () => {
    const checkout = vi
      .spyOn(api, 'billingCheckout')
      .mockResolvedValue({ url: 'https://checkout.example/1' });
    await open();
    expect(screen.getByRole<HTMLInputElement>('radio', { checked: true }).value).toBe('yearly');
    fireEvent.click(screen.getByRole('radio', { name: /^Month/ }));
    fireEvent.click(pay());

    await waitFor(() =>
      expect(window.location.assign).toHaveBeenCalledWith('https://checkout.example/1'),
    );
    expect(checkout).toHaveBeenCalledWith('monthly');
    expect(localStorage.getItem('anabasis.checkout')).not.toBeNull();
  });

  it('ξεκινά από το πακέτο που διάλεξε στη σελίδα υποδοχής', async () => {
    vi.spyOn(api, 'billingConfig').mockResolvedValue(billingConfig());
    renderAt('/plans', <PlanPicker account={testAccount()} wanted="founding" />);
    const chosen = await screen.findByRole<HTMLInputElement>('radio', { checked: true });
    expect(chosen.value).toBe('founding');
  });

  it('εξηγεί την αποτυχία και αφήνει νέα προσπάθεια', async () => {
    vi.spyOn(api, 'billingCheckout').mockRejectedValue(new ApiError(409, 'founding_sold_out', 'x'));
    await open();
    fireEvent.click(pay());
    expect((await screen.findByRole('alert')).textContent).toMatch(/founding price is gone/);
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(localStorage.getItem('anabasis.checkout')).toBeNull();
    expect(pay().disabled).toBe(false);
  });

  it('χωρίς server δείχνει κουμπί για νέα προσπάθεια, όχι κενή σελίδα', async () => {
    vi.spyOn(api, 'billingConfig').mockRejectedValue(new Error('x'));
    renderAt('/plans', <PlanPicker account={testAccount()} />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
