import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { db } from '@/lib/db';
import { bootstrapDB } from '@/lib/db/bootstrap';
import { resetSession } from '@/lib/db/session';
import { AUTH_CHANGED_EVENT, readStoredAuth } from '@/lib/api/client';
import { hasOnboarded } from '@/lib/onboarding';
import { createMemoryStorage, FakeServer } from '@/test/fakeServer';
import { renderAt } from '@/test/render';
import { LoginPage } from './LoginPage';

const EMAIL = 'user@example.com';
let server: FakeServer;

beforeEach(async () => {
  server = new FakeServer();
  server.install();
  await Promise.all(db.tables.map((t) => t.clear()));
  vi.stubGlobal('localStorage', createMemoryStorage());
  vi.stubGlobal('sessionStorage', createMemoryStorage());
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
  resetSession();
  await bootstrapDB();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const at = () => screen.getByTestId('location').textContent;
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

async function askForCode() {
  await screen.findByLabelText('Email');
  type('Email', EMAIL);
  click('Email me a code');
  await screen.findByLabelText('6-digit code');
}

describe('σύνδεση με κωδικό στο email', () => {
  it('φτιάχνει λογαριασμό χωρίς κουμπί στο τελευταίο ψηφίο', async () => {
    renderAt('/login', <LoginPage />);
    await askForCode();
    type('6-digit code', '123 456');

    await waitFor(() => expect(at()).toBe('/'));
    expect(readStoredAuth()?.account.email).toBe(EMAIL);
    // Νέος λογαριασμός: το πρώτο στήσιμο περιμένει στην επόμενη σελίδα.
    expect(hasOnboarded()).toBe(false);
  });

  it('δεν ξαναδείχνει το στήσιμο σε όποιον έχει ήδη λογαριασμό', async () => {
    server.addAccount('acc-1', EMAIL);
    renderAt('/login', <LoginPage />);
    await askForCode();
    type('6-digit code', '123456');

    await waitFor(() => expect(at()).toBe('/'));
    expect(hasOnboarded()).toBe(true);
  });

  it('με λάθος κωδικό εξηγεί και αδειάζει το πεδίο', async () => {
    renderAt('/login', <LoginPage />);
    await askForCode();
    type('6-digit code', '000000');

    expect((await screen.findByRole('alert')).textContent).toContain("isn't right");
    expect((screen.getByLabelText('6-digit code') as HTMLInputElement).value).toBe('');
    expect(screen.getByText(EMAIL)).toBeTruthy();
    expect(readStoredAuth()).toBeNull();

    type('6-digit code', '123456');
    // Ως το τέλος της εισόδου, αλλιώς η ουρά της σβήνει τον κωδικό που περιμένει η επόμενη δοκιμή.
    await waitFor(() => expect(at()).toBe('/'));
    expect(readStoredAuth()).not.toBeNull();
  });

  it('συνεχίζει από τον κωδικό όταν το κινητό έκλεισε τη σελίδα στο μεταξύ', async () => {
    const page = renderAt('/login', <LoginPage />);
    await askForCode();
    page.unmount();

    renderAt('/login', <LoginPage />);
    expect(screen.getByLabelText('6-digit code')).toBeTruthy();
    expect(screen.getByText(EMAIL)).toBeTruthy();
  });
});

describe('σύνδεση με κωδικό πρόσβασης', () => {
  it('με λάθος κωδικό κρατά το email και τη φόρμα', async () => {
    renderAt('/login', <LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use a password instead' }));
    type('Email', EMAIL);
    type('Password', 'wrong-password');
    click('Log in');

    expect((await screen.findByRole('alert')).textContent).toBe('Wrong email or password.');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe(EMAIL);
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });

  it('δεν προσφέρει εγγραφή με σκέτο κωδικό όταν ο server στέλνει email', async () => {
    renderAt('/login', <LoginPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use a password instead' }));
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
  });
});

describe('επιστροφή από το Google', () => {
  it('ολοκληρώνει την είσοδο και πάει στο πλάνο που διάλεξε στο landing', async () => {
    sessionStorage.setItem('anabasis.login.next', '/plans?buy=founding');
    server.googleEmail = EMAIL;
    renderAt('/login?google=done', <LoginPage />);

    await waitFor(() => expect(at()).toBe('/plans?buy=founding'));
    expect(readStoredAuth()?.account.email).toBe(EMAIL);
  });

  it('εξηγεί την αποτυχία και καθαρίζει τη διεύθυνση', async () => {
    renderAt('/login?error=oauth_denied', <LoginPage />);
    expect((await screen.findByRole('alert')).textContent).toBe('You cancelled the Google login.');
    await waitFor(() => expect(at()).toBe('/login'));
  });
});

describe('τι δείχνει η σελίδα', () => {
  it('εμφανίζει τη φόρμα ολόκληρη, όχι κομμάτι κομμάτι', async () => {
    renderAt('/login', <LoginPage />);
    expect(screen.queryByLabelText('Email')).toBeNull();

    await screen.findByLabelText('Email');
    expect(screen.getByText('Continue with Google')).toBeTruthy();
    expect(screen.getByText(/14 days/)).toBeTruthy();
  });

  it('χωρίς server προσφέρει νέα προσπάθεια', async () => {
    server.offline = true;
    renderAt('/login', <LoginPage />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    server.offline = false;
    fireEvent.click(retry);
    expect(await screen.findByText('Continue with Google')).toBeTruthy();
  });

  it('κρύβει το Google και τη δοκιμή όπου δεν υπάρχουν', async () => {
    server.methods = { google: false, email_code: true, password_signup: false };
    server.billing = { ...server.billing, trial_days: 0 };
    renderAt('/login', <LoginPage />);
    expect(await screen.findByRole('button', { name: 'Use a password instead' })).toBeTruthy();
    expect(screen.queryByText('Continue with Google')).toBeNull();
    expect(screen.queryByText(/free/)).toBeNull();
  });

  it('πριν ανοίξουν οι συνδρομές λέει ότι είναι δωρεάν, όχι ότι υπάρχει δοκιμή', async () => {
    server.billing = { ...server.billing, enabled: false };
    renderAt('/login', <LoginPage />);
    expect(await screen.findByText(/Everything is free for now/)).toBeTruthy();
    expect(screen.queryByText(/14 days/)).toBeNull();
  });

  it('στέλνει μέσα όποιον είναι ήδη συνδεδεμένος', async () => {
    server.googleEmail = EMAIL;
    const first = renderAt('/login?google=done', <LoginPage />);
    await waitFor(() => expect(readStoredAuth()).not.toBeNull());
    await waitFor(() => expect(at()).toBe('/'));
    first.unmount();

    renderAt('/login?plan=monthly', <LoginPage />);
    expect(at()).toBe('/plans?buy=monthly');
  });
});
