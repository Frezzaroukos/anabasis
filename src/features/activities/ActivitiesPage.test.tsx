import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { ActivitiesPage } from './ActivitiesPage';
import { db } from '@/lib/db';
import { createActivity } from '@/lib/db/queries';
import { SEED_ACTIVITIES } from '@/lib/db/seeds';
import { setCurrentUserId } from '@/lib/db/session';
import { ToastProvider } from '@/components/ui/toast';
import { chooseAction } from '@/test/menu';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

beforeEach(async () => {
  setCurrentUserId('activities-page-test');
  await db.activities.clear();
  await db.activities.bulkAdd(SEED_ACTIVITIES);
  await db.workouts.clear();
  await db.sets.clear();
  await db.personal_records.clear();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderPage() {
  return render(
    <I18nextProvider i18n={i18next}>
      <ToastProvider>
        <MemoryRouter>
          <ActivitiesPage />
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </I18nextProvider>,
  );
}

describe('ActivitiesPage — διαγραφή custom δραστηριότητας', () => {
  it('διαγράφεται μόνο δική σου δραστηριότητα, μετά από επιβεβαίωση', async () => {
    const custom = await createActivity({ label: 'Parkour' });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Run' }));
    const builtinMenu = await screen.findByRole('dialog', { name: 'Run' });
    expect(within(builtinMenu).queryByRole('button', { name: 'Delete' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await chooseAction('Parkour', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete “Parkour”?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('Parkour')).toBeNull());
    expect((await db.activities.get(custom.id))?.deleted_at).toBeTruthy();

    const toast = screen.getByRole('status');
    expect(toast.textContent).toContain('Activity deleted');
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByText('Parkour')).toBeTruthy());
    expect((await db.activities.get(custom.id))?.deleted_at).toBeNull();
  });

  it('ξεκινά τρέξιμο απευθείας από τη δραστηριότητα (χωρίς πρόγραμμα)', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Start: Run' }));

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workout/active'));
    const [workout] = await db.workouts.toArray();
    expect(workout?.activity_kind).toBe('run');
    expect(workout?.workout_type).toBe('Run');
    expect(workout?.ended_at).toBeNull();
  });
});
