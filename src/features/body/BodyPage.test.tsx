import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import en from '@/i18n/en.json';
import { db } from '@/lib/db';
import { getBodyMetric, localDay, saveBodyMetric } from '@/lib/db/queries';
import { setCurrentUserId } from '@/lib/db/session';
import { formatDay } from '@/lib/format';
import { chooseAction } from '@/test/menu';
import { renderAt } from '@/test/render';
import { recordScreens } from '@/test/screens';
import type { AppSettings } from '@/lib/db/types';
import { BodyConsentDialog } from './BodyConsentDialog';
import { BodyPage } from './BodyPage';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDay(d);
};
const open = (path = '/body') =>
  renderAt(
    path,
    <>
      <BodyPage />
      <BodyConsentDialog />
    </>,
  );
const consent = (body_consent_at: string | null) =>
  db.app_settings.put({ id: 'body-page', user_id: 'body-page', body_consent_at } as AppSettings);
const field = (name: string) => screen.findByRole<HTMLInputElement>('textbox', { name });
const date = () => screen.findByLabelText<HTMLInputElement>('Date');
const card = (title: string) =>
  within(screen.getByRole('heading', { name: title }).closest('section')!);

beforeEach(async () => {
  setCurrentUserId('body-page');
  await db.body_metrics.clear();
  await consent('2026-12-24T10:00:00.000Z');
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

describe('πρώτη φορά', () => {
  it('μόνο η καταγραφή, με το γιατί, χωρίς άδεια γραφήματα', async () => {
    open();
    expect(await screen.findByText(en.body.emptyHint)).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Log']);
    expect((await field('Weight (kg)')).value).toBe('');
  });
});

describe('χωριστή συγκατάθεση', () => {
  const ask = () => screen.findByRole('dialog', { name: en.bodyConsent.title });
  const save = async (kg: string) => {
    fireEvent.change(await field('Weight (kg)'), { target: { value: kg } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  };
  const agreedAt = async () => (await db.app_settings.get('body-page'))?.body_consent_at;

  it('ρωτά πριν γραφτεί οτιδήποτε, και το «όχι» δεν αποθηκεύει', async () => {
    await consent(null);
    open();
    await save('81');
    const dialog = within(await ask());
    expect(await db.body_metrics.count()).toBe(0);
    fireEvent.click(dialog.getByRole('button', { name: en.bodyConsent.no }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await db.body_metrics.count()).toBe(0);
    expect(await agreedAt()).toBeNull();
    // Ό,τι έγραψε μένει στο πεδίο.
    expect((await field('Weight (kg)')).value).toBe('81');
  });

  it('το «συμφωνώ» αποθηκεύει, γράφει πότε, και δεν ξαναρωτά', async () => {
    await consent(null);
    open();
    await save('81');
    fireEvent.click(within(await ask()).getByRole('button', { name: en.bodyConsent.yes }));
    await waitFor(async () => expect((await getBodyMetric(localDay()))?.weight_kg).toBe(81));
    expect(await agreedAt()).toMatch(/^\d{4}-\d\d-\d\dT/);

    await screen.findByRole('button', { name: 'Save' }, { timeout: 3000 });
    await save('82');
    await waitFor(async () => expect((await getBodyMetric(localDay()))?.weight_kg).toBe(82));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('με βάρος, λίπος και βήματα', () => {
  beforeEach(async () => {
    await saveBodyMetric(daysAgo(2), { weight_kg: 79, body_fat_pct: 18, steps: 8000 });
    await saveBodyMetric(daysAgo(1), { weight_kg: 78.5, body_fat_pct: 17.5, steps: 9500 });
    await saveBodyMetric(localDay(), { weight_kg: 78, body_fat_pct: 17, steps: 11000 });
  });

  it('το καθένα λέει πού είσαι και πόσο άλλαξε', async () => {
    open();
    await screen.findByRole('heading', { name: 'Weight' });
    expect(card('Weight').getByText('78 kg')).toBeTruthy();
    expect(card('Weight').getByText(/^−1 kg since /)).toBeTruthy();
    expect(card('Body fat').getByText('17%')).toBeTruthy();
    expect(card('Body fat').getByText(/^−1% since /)).toBeTruthy();
    expect(card('Steps').getByText('9500 a day')).toBeTruthy();
  });

  it('δεν ζητά ούτε στιγμή το πρώτο βάρος από κάποιον που έχει ήδη μετρήσεις', async () => {
    const screens = recordScreens();
    open();
    expect(await screen.findByRole('heading', { name: 'Weight' })).toBeTruthy();
    expect(screens.filter((text) => text.includes(en.body.emptyHint))).toEqual([]);
  });

  it('η διόρθωση φέρνει τη μέρα στη φόρμα, με ό,τι είχε γραφτεί τότε', async () => {
    open();
    await screen.findByText('Recent entries');
    await chooseAction(formatDay(daysAgo(2)), 'Edit');
    await waitFor(async () => expect((await field('Weight (kg)')).value).toBe('79'));
    expect((await field('Body fat (%)')).value).toBe('18');
    expect((await field('Steps')).value).toBe('8000');
    expect((await date()).value).toBe(daysAgo(2));
  });

  it('η διαγραφή ρωτά πρώτα, και η ακύρωση δεν σβήνει τίποτα', async () => {
    open();
    await screen.findByText('Recent entries');
    await chooseAction(formatDay(daysAgo(2)), 'Delete');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(en.body.deleteEntryTitle)).toBeNull());
    expect(card('Recent entries').getByText('79 kg')).toBeTruthy();

    await chooseAction(formatDay(daysAgo(2)), 'Delete');
    const ask = await screen.findByRole('dialog', { name: en.body.deleteEntryTitle });
    fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(card('Recent entries').queryByText('79 kg')).toBeNull());
  });
});

describe('καταγραφή', () => {
  it('ξεκινά από το τελευταίο βάρος και πάει ανά 0,1', async () => {
    await saveBodyMetric(daysAgo(1), { weight_kg: 80.4 });
    open();
    const weight = await field('Weight (kg)');
    await waitFor(() => expect(weight.value).toBe('80.4'));
    expect(screen.getByText(en.body.prefilledFromLast)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Increase weight' }));
    expect(weight.value).toBe('80.5');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getBodyMetric(localDay()))?.weight_kg).toBe(80.5));
    expect(await screen.findByRole('button', { name: 'Saved' })).toBeTruthy();
  });

  it('τα υπόλοιπα πεδία είναι κλειστά ώσπου να τα χρησιμοποιήσει κάποιος', async () => {
    await saveBodyMetric(daysAgo(1), { weight_kg: 80 });
    const { unmount } = open();
    const closed = (await screen.findByText(en.body.more)).closest('details')!;
    expect(closed.open).toBe(false);
    unmount();

    await saveBodyMetric(daysAgo(1), { steps: 7000 });
    open();
    expect((await screen.findByText(en.body.more)).closest('details')!.open).toBe(true);
  });

  it('ανοίγει στη μέρα που ζητήθηκε, όχι σε μελλοντική', async () => {
    const { unmount } = open(`/body?date=${daysAgo(9)}`);
    expect((await date()).value).toBe(daysAgo(9));
    unmount();
    open(`/body?date=${daysAgo(-9)}`);
    expect((await date()).value).toBe(localDay());
  });
});

describe('περίμετροι', () => {
  beforeEach(async () => {
    await saveBodyMetric(daysAgo(4), { waist_cm: 84 });
    await saveBodyMetric(daysAgo(2), { waist_cm: 83, chest_cm: 100 });
    await saveBodyMetric(localDay(), { waist_cm: 82 });
  });

  it('δείχνει μόνο όσες έχουν μετρηθεί, με τη διαφορά από την πρώτη φορά', async () => {
    open();
    const select = await screen.findByLabelText<HTMLSelectElement>('Measurement');
    expect([...select.options].map((o) => o.text)).toEqual(['Waist', 'Chest']);
    expect(card('Measurements').getByText('82 cm')).toBeTruthy();
    expect(card('Measurements').getByText(/^−2 cm since /)).toBeTruthy();

    fireEvent.change(select, { target: { value: 'chest_cm' } });
    expect(card('Measurements').getByText('100 cm')).toBeTruthy();
    expect(card('Measurements').queryByText(/since/)).toBeNull();
  });

  it('αποθηκεύει νέα τιμή', async () => {
    open();
    fireEvent.change(await field('Waist (cm)'), { target: { value: '81' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getBodyMetric(localDay()))?.waist_cm).toBe(81));
  });

  it('εξηγεί μια τιμή που δεν γίνεται', async () => {
    open();
    const waist = await field('Waist (cm)');
    fireEvent.change(waist, { target: { value: '9999' } });
    expect(waist.getAttribute('aria-invalid')).toBe('true');
    expect(await screen.findByText(en.body.invalidMeasurement)).toBeTruthy();
  });
});
