import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next, { type i18n as I18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import en from '@/i18n/en.json';
import { db } from '@/lib/db/schema';
import { setCurrentUserId } from '@/lib/db/session';
import { SEED_EXERCISES } from '@/lib/db/seeds';
import type { AppSettings } from '@/lib/db/types';
import { ImportPage } from './ImportPage';

let i18nTest: I18n;

beforeAll(async () => {
  i18nTest = i18next.createInstance();
  await i18nTest.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

beforeEach(async () => {
  setCurrentUserId('import-page-test-profile');
  await db.app_settings.put({
    id: 'import-page',
    user_id: 'import-page-test-profile',
    body_consent_at: '2026-12-24T10:00:00.000Z',
  } as AppSettings);
  await db.exercises.clear();
  await db.workouts.clear();
  await db.sets.clear();
  await db.personal_records.clear();
  await db.body_metrics.clear();
  await db.exercises.bulkPut(SEED_EXERCISES);
});

function renderPage() {
  return render(
    <I18nextProvider i18n={i18nTest}>
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const STRONG_CSV = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2025-01-15 17:45:32,"Push Day",1h 30m,"Bench Press",1,80,8,,,,,8
2025-01-15 17:45:32,"Push Day",1h 30m,"Zercher Squat",1,60,5,,,,,`;

describe('ImportPage — Strong CSV flow', () => {
  it('preview → confirm: δείχνει counts/νέες ασκήσεις και γράφει στη βάση', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Strong CSV' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: STRONG_CSV } });

    // preview με counts + ποιες ασκήσεις θα δημιουργηθούν (async lookup)
    await waitFor(() => expect(screen.getByText(/1 workout · 2 sets/)).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByText('Zercher Squat', { selector: 'span' })).toBeTruthy(),
    );
    expect(screen.getByText(/1 new exercise will be created/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Import 1 workout' }));
    await waitFor(() =>
      expect(
        screen.getByText('Done. Workouts: 1 · sets: 2 · new exercises: 1 · duplicates skipped: 0'),
      ).toBeTruthy(),
    );
    expect(await db.workouts.count()).toBe(1);
    expect(await db.sets.count()).toBe(2);
  });

  it('ξετσεκαρισμένο workout δεν εισάγεται', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Strong CSV' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: STRONG_CSV } });
    await waitFor(() => expect(screen.getByLabelText('2025-01-15')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('2025-01-15')); // ξετσεκάρισμα
    expect(
      (screen.getByRole('button', { name: 'Import 0 workouts' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('ImportPage — Notion daily flows', () => {
  it('βάρος: γράφει weight_kg στα body_metrics (default source)', async () => {
    renderPage(); // default source πλέον: notion-weights (θερμίδες εκτός scope)
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Οκτώβριος:\n- [x] 04-10-2025: 71,5\n- [x] 05-10-2025: 71.2' },
    });

    await waitFor(() => expect(screen.getByText(/Preview · 2 days/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 days' }));
    await waitFor(() => expect(screen.getByText(/Added: 2/)).toBeTruthy());

    const metrics = await db.body_metrics.toArray();
    expect(metrics.map((m) => m.weight_kg).sort()).toEqual([71.2, 71.5]);
    // οι θερμίδες βγήκαν εκτός scope — δεν γράφονται πουθενά
    expect(metrics.every((m) => m.calories_in === null)).toBe(true);
  });
});
