import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import en from '@/i18n/en.json';
import { api, ApiError, type AdminReport, type AdminStats, type AdminUser } from '@/lib/api/client';
import type { AdminCode, AdminWithdrawal, BillingConfig } from '@/lib/api/types';
import { testAccount } from '@/test/render';
import { AdminPage } from './AdminPage';

vi.mock('@/lib/api/session', () => ({
  useAccount: () => testAccount({ id: 'admin-1', email: 'me@example.com', role: 'admin' }),
}));

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

const STATS: AdminStats = {
  accounts: 2,
  active_accounts: 2,
  disabled_accounts: 0,
  admins: 1,
  pro_accounts: 0,
  sessions: 3,
  rows: 1200,
  two_weeks_old: 12,
  second_week: 5,
  db_size_bytes: 5 * 1024 * 1024,
  uptime_seconds: 3600,
};

const USERS: AdminUser[] = [
  {
    id: 'admin-1',
    email: 'me@example.com',
    role: 'admin',
    disabled: false,
    created_at: '2026-01-01T00:00:00Z',
    last_sync_at: '2026-02-01T10:00:00Z',
    row_count: 900,
    sessions: 2,
    auth_provider: 'password',
    password_set: true,
    plan: 'free',
    plan_expires_at: null,
    plan_source: null,
    plan_active: false,
    access: { allowed: true, level: 'admin', until: null },
  },
  {
    id: 'u-2',
    email: 'friend@proton.me',
    role: 'user',
    disabled: false,
    created_at: '2026-01-05T00:00:00Z',
    last_sync_at: null,
    row_count: 300,
    sessions: 1,
    auth_provider: 'google',
    password_set: false,
    plan: 'free',
    plan_expires_at: null,
    plan_source: null,
    plan_active: false,
    access: { allowed: true, level: 'trial', until: '2026-01-19T12:00:00Z' },
  },
];

const FRIEND = USERS[1]!;
const PAID: AdminUser = {
  ...FRIEND,
  id: 'u-3',
  email: 'paid@example.com',
  plan: 'pro',
  plan_expires_at: '2026-02-10T12:00:00Z',
  plan_source: 'stripe',
  plan_active: true,
  access: { allowed: true, level: 'pro', until: '2026-02-10T12:00:00Z' },
};
const GIFT: AdminUser = {
  ...PAID,
  id: 'u-4',
  email: 'gift@example.com',
  plan_expires_at: null,
  plan_source: 'admin',
  access: { allowed: true, level: 'lifetime', until: null, gift: true },
};
const EXPIRED: AdminUser = {
  ...FRIEND,
  id: 'u-5',
  email: 'late@example.com',
  access: { allowed: false, level: 'expired', until: '2026-01-15T12:00:00Z' },
};

function renderPage() {
  return render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

function stub(users: AdminUser[], stats: AdminStats = STATS, reports: AdminReport[] = []) {
  vi.spyOn(api, 'adminListUsers').mockResolvedValue(users);
  vi.spyOn(api, 'adminStats').mockResolvedValue(stats);
  vi.spyOn(api, 'adminReports').mockResolvedValue(reports);
  vi.spyOn(api, 'adminWithdrawals').mockResolvedValue([]);
}

beforeEach(() => {
  vi.spyOn(api, 'adminCodes').mockResolvedValue([]);
});

/**
 * Ο πυρήνας του μετώπου: η σελίδα έκανε `{(users ?? []).map(...)}` — όσο
 * φόρτωνε ΚΑΙ όταν αποτύγχανε έδειχνε το ίδιο πράγμα, δηλαδή τίποτα. Ο admin
 * δεν μπορούσε να ξεχωρίσει «περίμενε» από «δεν υπάρχει κανείς» από «χάλασε».
 */
describe('AdminPage — καταστάσεις φόρτωσης', () => {
  it('όσο φορτώνει ΔΕΝ ισχυρίζεται ότι δεν υπάρχουν λογαριασμοί', () => {
    vi.spyOn(api, 'adminListUsers').mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, 'adminStats').mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, 'adminReports').mockResolvedValue([]);
    vi.spyOn(api, 'adminWithdrawals').mockResolvedValue([]);
    renderPage();
    expect(screen.queryByText('No accounts yet.')).toBeNull();
    expect(screen.queryByText('me@example.com')).toBeNull();
  });

  it('σε σφάλμα δείχνει μήνυμα ΚΑΙ κουμπί επανάληψης που ξαναφορτώνει', async () => {
    const list = vi.spyOn(api, 'adminListUsers').mockRejectedValue(new Error('boom'));
    vi.spyOn(api, 'adminStats').mockRejectedValue(new Error('boom'));
    vi.spyOn(api, 'adminReports').mockResolvedValue([]);
    vi.spyOn(api, 'adminWithdrawals').mockResolvedValue([]);
    renderPage();

    await screen.findByText("Couldn't load admin data.");
    list.mockResolvedValue(USERS);
    vi.spyOn(api, 'adminStats').mockResolvedValue(STATS);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('friend@proton.me')).toBeTruthy();
  });

  it('λέει πόσοι έμειναν και τη δεύτερη εβδομάδα, και τίποτα όσο δεν έχει κλείσει κανείς δύο', async () => {
    const tile = async () => (await screen.findByText('Logged in week two as well')).parentElement!.textContent;
    stub([], STATS);
    renderPage();
    expect(await tile()).toContain('5 / 12');
    cleanup();
    stub([], { ...STATS, two_weeks_old: 0, second_week: 0 });
    renderPage();
    expect(await tile()).toContain('—');
  });

  it('με μηδέν λογαριασμούς το λέει ρητά', async () => {
    stub([], { ...STATS, accounts: 0, active_accounts: 0, admins: 0, sessions: 0, rows: 0 });
    renderPage();
    expect(await screen.findByText('No accounts yet.')).toBeTruthy();
  });
});

describe('AdminPage — αναζήτηση & φίλτρα', () => {
  it('δείχνει πόσα από πόσα και στενεύει με την αναζήτηση', async () => {
    stub(USERS);
    renderPage();

    expect(await screen.findByText('2 of 2')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by email' }), {
      target: { value: 'proton' },
    });
    await waitFor(() => expect(screen.getByText('1 of 2')).toBeTruthy());
    expect(screen.queryByText('me@example.com')).toBeNull();
  });

  it('χωρίς αποτελέσματα προσφέρει καθαρισμό φίλτρων — όχι κενή οθόνη', async () => {
    stub(USERS);
    renderPage();
    await screen.findByText('2 of 2');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by email' }), {
      target: { value: 'nobody' },
    });
    expect(await screen.findByText('No account matches this search.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('me@example.com')).toBeTruthy();
  });

  it('κάθε φίλτρο κρατά όσους έχουν αυτή την πρόσβαση', async () => {
    stub([...USERS, PAID, GIFT, EXPIRED]);
    renderPage();
    await screen.findByText('5 of 5');
    const shown = () => screen.getAllByText(/@/).map((el) => el.textContent);

    fireEvent.click(screen.getByRole('button', { name: 'On trial' }));
    expect(shown()).toEqual(['friend@proton.me']);
    fireEvent.click(screen.getByRole('button', { name: 'On a plan' }));
    expect(shown()).toEqual(['paid@example.com', 'gift@example.com']);
    fireEvent.click(screen.getByRole('button', { name: 'Expired' }));
    expect(shown()).toEqual(['late@example.com']);
  });
});

describe('AdminPage — ποιος έχει πρόσβαση', () => {
  it('λέει ως πότε, και ξεχωρίζει ποιος πλήρωσε από ποιον έχει δώρο', async () => {
    stub([...USERS, PAID, GIFT, EXPIRED]);
    renderPage();
    expect(await screen.findByText('Until Jan 19, 2026')).toBeTruthy();
    expect(screen.getByText('Until Feb 10, 2026')).toBeTruthy();
    expect(screen.getByText('Ended Jan 15, 2026')).toBeTruthy();
    expect(screen.getByText('Paid')).toBeTruthy();
    expect(screen.getByText('Gift')).toBeTruthy();
    expect(screen.getByText('Paid 1 · Gifts 1')).toBeTruthy();
  });

  it('σε όποιον πληρώνει δίνει δώρο, αλλά δεν τελειώνει ό,τι πλήρωσε', async () => {
    stub([PAID]);
    vi.spyOn(api, 'adminSetPlan').mockRejectedValue(new ApiError(409, 'subscription_active', 'x'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Give access' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'paid@example.com' }));
    expect(sheet.queryByRole('button', { name: 'End now' })).toBeNull();
    fireEvent.click(sheet.getByRole('radio', { name: '30 days' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect((await sheet.findByRole('alert')).textContent).toBe(en.codes.accessRenews);
  });

  it('λέει αν πουλιούνται συνδρομές, και φωνάζει όταν δεν υπάρχει καμία τιμή', async () => {
    const plans = [{ id: 'monthly' }] as never;
    const config = { enabled: false, opens_at: null, founding_limit: 250, trial_days: 14, plans };
    for (const [answer, text] of [
      [{ ...config, enabled: true }, /Subscriptions: open\. After 14 trial days/],
      [{ ...config, opens_at: '2027-02-01T00:00:00Z' }, /open on .*2027/],
      [config, /Subscriptions: closed/],
      [{ ...config, plans: [] }, /No plan is on sale/],
    ] as const) {
      stub([]);
      vi.spyOn(api, 'billingConfig').mockResolvedValue(answer as BillingConfig);
      const { unmount } = renderPage();
      expect(await screen.findByText(text)).toBeTruthy();
      unmount();
    }
  });

  it('αλλάζει το email όποιου έχασε το παλιό του, ποτέ το δικό του', async () => {
    stub(USERS);
    const setEmail = vi
      .spyOn(api, 'adminSetEmail')
      .mockRejectedValueOnce(new ApiError(409, 'email_taken', 'x'))
      .mockResolvedValue({ email: 'new@example.com' });
    renderPage();
    const buttons = await screen.findAllByRole('button', { name: 'Change email' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    const sheet = within(await screen.findByRole('dialog', { name: 'friend@proton.me' }));
    fireEvent.change(sheet.getByLabelText('New email'), { target: { value: ' new@example.com ' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect((await sheet.findByRole('alert')).textContent).toBe(en.errors.email_taken);
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setEmail).toHaveBeenLastCalledWith('u-2', 'new@example.com');
  });

  it('το δώρο τελειώνει όποτε το πει ο διαχειριστής: τώρα ή σε μια μέρα που διαλέγει', async () => {
    stub([GIFT]);
    const setPlan = vi.spyOn(api, 'adminSetPlan').mockResolvedValue({});
    renderPage();
    const open = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Change access' }));
      return within(await screen.findByRole('dialog', { name: 'gift@example.com' }));
    };
    let sheet = await open();
    expect(sheet.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
    fireEvent.click(sheet.getByRole('button', { name: 'End now' }));
    await waitFor(() => expect(setPlan).toHaveBeenCalledWith('u-4', { plan: 'free' }));

    sheet = await open();
    fireEvent.click(sheet.getByRole('radio', { name: 'Until a date' }));
    fireEvent.change(sheet.getByLabelText('Last day'), { target: { value: '2027-03-31' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(setPlan).toHaveBeenLastCalledWith('u-4', { plan: 'pro', until: '2027-03-31' }),
    );
  });

  it('στον διαχειριστή δεν προσφέρει πρόσβαση, την έχει πάντα', async () => {
    stub([USERS[0]!]);
    renderPage();
    expect(await screen.findByText('No expiry')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Give access' })).toBeNull();
  });
});

describe('AdminPage — ενέργειες', () => {
  it('δεν προσφέρει «Disable» στον ίδιο σου τον λογαριασμό (ο server το απορρίπτει)', async () => {
    stub(USERS);
    renderPage();
    await screen.findByText('me@example.com');
    // Ένα μόνο κουμπί Disable: του άλλου χρήστη, όχι του δικού μου.
    expect(screen.getAllByRole('button', { name: 'Disable' })).toHaveLength(1);
  });

  it('δείχνει τον προσωρινό κωδικό με προειδοποίηση μιας χρήσης', async () => {
    stub(USERS);
    vi.spyOn(api, 'adminResetPassword').mockResolvedValue({ temp_password: 'temp-abc123' });
    renderPage();
    await screen.findByText('friend@proton.me');

    // Στον δικό σου λογαριασμό αλλάζεις κωδικό από τη σελίδα «Λογαριασμός».
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('temp-abc123')).toBeTruthy();
    expect(screen.getByText(/Shown once/)).toBeTruthy();
  });

  it('το μέγεθος βάσης «—» όταν ο server δεν μπορεί να το διαβάσει', async () => {
    stub(USERS, { ...STATS, db_size_bytes: null });
    renderPage();
    await screen.findByText('me@example.com');
    // 5.0 MB θα φαινόταν αν το κρύβαμε πίσω από ψεύτικο μηδέν.
    expect(screen.queryByText('5.0 MB')).toBeNull();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});

const REPORT: AdminReport = {
  id: 'rep-1',
  reporter_id: 'u-reporter',
  reporter_username: 'reporter',
  target_account_id: 'u-target',
  target_username: 'targetuser',
  reason: 'spam',
  note: 'fake account',
  status: 'open',
  created_at: '2026-03-01T10:00:00Z',
  reviewed_at: null,
  reviewer_id: null,
};

describe('AdminPage — αναφορές', () => {
  it('δείχνει reporter/target/λόγο/σημείωση για τις ανοιχτές αναφορές', async () => {
    stub(USERS, STATS, [REPORT]);
    renderPage();

    expect(await screen.findByText('reporter')).toBeTruthy();
    expect(screen.getByText('@targetuser')).toBeTruthy();
    expect(screen.getByText('Spam')).toBeTruthy();
    expect(screen.getByText(/fake account/)).toBeTruthy();
  });

  const reviewing = () => {
    vi.spyOn(api, 'adminListUsers').mockResolvedValue(USERS);
    vi.spyOn(api, 'adminStats').mockResolvedValue(STATS);
    vi.spyOn(api, 'adminReports').mockResolvedValueOnce([REPORT]).mockResolvedValue([]);
    return vi.spyOn(api, 'adminReviewReport').mockResolvedValue({ ok: true });
  };

  it('όταν δεν υπάρχει παραβίαση κλείνει χωρίς να αγγίξει το προφίλ', async () => {
    const review = reviewing();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: en.admin.reportsDismiss }));
    await waitFor(() => expect(review).toHaveBeenCalledWith('rep-1', 'dismissed', false));
    expect(await screen.findByText('No reports here.')).toBeTruthy();
  });

  it('το προφίλ καθαρίζεται μόνο αφού ρωτήσει', async () => {
    const review = reviewing();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: en.admin.reportsClear }));
    const ask = await screen.findByRole('dialog', { name: 'Clear the profile @targetuser?' });
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: en.admin.reportsClear }));
    await waitFor(() => expect(review).toHaveBeenCalledWith('rep-1', 'reviewed', true));
  });

  it('χωρίς αναφορές λέει ρητά «καμία» — όχι κενή οθόνη', async () => {
    stub(USERS, STATS, []);
    renderPage();
    expect(await screen.findByText('No reports here.')).toBeTruthy();
  });
});

describe('AdminPage — υπαναχωρήσεις', () => {
  const OPEN: AdminWithdrawal = {
    id: 'W-1234ABCD',
    name: 'Anna Papa',
    email: 'anna@example.com',
    plan: 'monthly',
    created_at: '2026-12-20T10:00:00Z',
    done_at: null,
    last_payment_at: '2026-12-18T10:00:00Z',
    confirmed: true,
  };

  it('ξεχωρίζει όποια ήρθε από κάποιον χωρίς σύνδεση', async () => {
    stub(USERS);
    vi.spyOn(api, 'adminWithdrawals').mockResolvedValue([
      OPEN,
      { ...OPEN, id: 'W-5678', name: 'Someone Else', confirmed: false },
    ]);
    renderPage();
    await screen.findByText(/Someone Else/);
    expect(screen.getAllByText(en.admin.withdrawals.unconfirmed)).toHaveLength(1);
  });

  it('δείχνει ποιος, τι και πότε, και κλείνει μετά την επιστροφή', async () => {
    stub(USERS);
    const list = vi.spyOn(api, 'adminWithdrawals').mockResolvedValue([OPEN]);
    const done = vi.spyOn(api, 'adminWithdrawalDone').mockResolvedValue({ ok: true });
    renderPage();
    expect(await screen.findByText(/Anna Papa/)).toBeTruthy();
    expect(screen.getByText(/Last payment/)).toBeTruthy();

    list.mockResolvedValue([{ ...OPEN, done_at: '2026-12-23T10:00:00Z' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Refund done' }));
    expect(await screen.findByText(/^Done /)).toBeTruthy();
    expect(done).toHaveBeenCalledWith('W-1234ABCD');
  });

  it('δεν πιάνει χώρο όταν δεν υπάρχει καμία', async () => {
    stub(USERS);
    renderPage();
    expect(await screen.findByText('friend@proton.me')).toBeTruthy();
    expect(screen.queryByText('Withdrawals')).toBeNull();
  });
});

describe('AdminPage — κωδικοί', () => {
  const CODE: AdminCode = {
    id: 'c-1',
    prefix: 'ANB-7K4PX',
    offer: { kind: 'open' },
    note: 'Niki',
    redeem_by: null,
    max_uses: 1,
    uses: 0,
    created_at: '2026-12-24T10:00:00Z',
    revoked: false,
    live: true,
    used_by: [],
  };

  it('λέει τι δίνει ο καθένας, σε ποιον, και ποιος τον χρησιμοποίησε', async () => {
    stub(USERS);
    vi.spyOn(api, 'adminCodes').mockResolvedValue([
      CODE,
      {
        ...CODE,
        id: 'c-2',
        note: '',
        offer: { kind: 'discount', percent: 30, every_payment: true },
        uses: 1,
        live: false,
        used_by: [{ account_id: 'u-2', email: 'friend@proton.me', used_at: '2026-12-25T10:00:00Z', spent: false }],
      },
    ]);
    renderPage();
    expect(await screen.findByText('Niki')).toBeTruthy();
    expect(screen.getByText('Free, with no end date')).toBeTruthy();
    expect(screen.getByText('Not used yet')).toBeTruthy();
    expect(screen.getByText('ANB-7K4PX…')).toBeTruthy();
    expect(screen.getByText('30% off every payment')).toBeTruthy();
    expect(screen.getByText('friend@proton.me, Dec 25, 2026')).toBeTruthy();
    // Ακυρώνεται μόνο ό,τι μπορεί ακόμα να χρησιμοποιηθεί.
    expect(screen.getAllByRole('button', { name: 'Cancel code' })).toHaveLength(1);
  });

  it('φτιάχνει κωδικό έκπτωσης και δίνει σύνδεσμο για αποστολή', async () => {
    stub(USERS);
    const create = vi
      .spyOn(api, 'adminCreateCode')
      .mockResolvedValue({ ...CODE, code: 'ANB-7K4PX-Q2M9D', offer: { kind: 'discount', percent: 20, every_payment: false } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'New code' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'New code' }));
    fireEvent.click(sheet.getByRole('radio', { name: 'Discount' }));
    fireEvent.click(sheet.getByRole('button', { name: '20%' }));
    fireEvent.change(sheet.getByLabelText(/^For whom/), { target: { value: ' Niki ' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Create the code' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        offer: { kind: 'discount', percent: 20, every_payment: false },
        note: 'Niki',
        max_uses: 1,
      }),
    );
    expect(await sheet.findByText(/\/code\/ANB-7K4PX-Q2M9D$/)).toBeTruthy();
  });

  it('ακυρώνει μόνο αφού ρωτήσει', async () => {
    stub(USERS);
    vi.spyOn(api, 'adminCodes').mockResolvedValue([CODE]);
    const revoke = vi.spyOn(api, 'adminRevokeCode').mockResolvedValue({ ok: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel code' }));
    expect(revoke).not.toHaveBeenCalled();
    const ask = within(await screen.findByRole('dialog', { name: 'Cancel this code?' }));
    fireEvent.click(ask.getByRole('button', { name: 'Cancel code' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('c-1'));
  });
});
