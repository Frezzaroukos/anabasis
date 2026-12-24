import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { DataSettingsPage } from './DataSettingsPage';
import { db } from '@/lib/db';
import { markAccountProfile } from '@/lib/db/accountProfiles';
import { createExercise, createProfile, endWorkout, startWorkout } from '@/lib/db/queries';
import { setCurrentUserId } from '@/lib/db/session';
import { createMemoryStorage } from '@/test/fakeServer';

/**
 * «Delete all data» = δύο ανεξάρτητα confirms. Αυτό το test κλειδώνει ότι το
 * πρώτο δεν σβήνει τίποτα και ότι μόνο το δεύτερο εκτελεί το wipe.
 */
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
  setCurrentUserId('data-settings-test');
  await db.workouts.clear();
  await db.sets.clear();
  await db.exercises.clear();
  await db.activities.clear();
});

function renderPage() {
  return render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter>
        <DataSettingsPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('DataSettingsPage — delete all data', () => {
  it('θέλει δύο confirms και σβήνει μόνο στο δεύτερο', async () => {
    const ex = await createExercise({ name: 'Squat' });
    const w = await startWorkout('strength', '2026-08-15');
    await endWorkout(w.id, 600);
    expect(ex.id).toBeTruthy();

    renderPage();
    expect(await screen.findByText('planned')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all data' }));

    // Πρώτο confirm: εξήγηση, καμία διαγραφή ακόμα.
    await waitFor(() => expect(screen.getByText('Delete all data?')).toBeTruthy());
    expect((await db.workouts.get(w.id))?.deleted_at).toBeFalsy();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Δεύτερο confirm: τελική προειδοποίηση.
    await waitFor(() => expect(screen.getByText('Are you absolutely sure?')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Delete everything' }));

    await waitFor(() =>
      expect(screen.getByText(en.settings.deletedAll)).toBeTruthy(),
    );
    expect((await db.workouts.get(w.id))?.deleted_at).toBeTruthy();
  });
});

describe('DataSettingsPage — import feedback is brought into view', () => {
  it('scrolls the import preview into view after choosing a backup file', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    renderPage();
    const backup = JSON.stringify({ app: 'anabasis', version: 1, exportedAt: new Date().toISOString(), tables: {} });
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File([backup], 'backup.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
    // Είτε preview είτε μήνυμα σφάλματος — και τα δύο πρέπει να έρθουν στο οπτικό πεδίο.
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
  });
});

describe('DataSettingsPage — άλλα προφίλ στη συσκευή', () => {
  const button = () => screen.queryByRole('button', { name: en.settings.exportAllProfiles });

  beforeEach(async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    await db.users.clear();
    setCurrentUserId((await createProfile('Νίκος')).id);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('παλιό προφίλ χωρίς λογαριασμό εξάγεται', async () => {
    await createProfile('παλιό');
    renderPage();
    await waitFor(() => expect(button()).toBeTruthy());
  });

  it('λογαριασμός άλλου δεν προσφέρεται', async () => {
    const other = await createProfile('Μαρία');
    markAccountProfile(other.id);
    renderPage();
    await screen.findByText('planned');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(button()).toBeNull();
  });
});

describe('DataSettingsPage — προεπισκόπηση εισαγωγής', () => {
  it('λέει πόσα στοιχεία του αρχείου είναι χαλασμένα', async () => {
    const at = '2026-12-01T10:00:00.000Z';
    const exercises = [{ id: 'ok', name: 'Dip', updated_at: at }, { id: 'no-name', updated_at: at }];
    const file = new File(
      [JSON.stringify({ format: 'anabasis-backup', version: 3, data: { exercises } })],
      'backup.json',
    );
    const { container } = renderPage();
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(await screen.findByText('1 item is damaged and will be left out')).toBeTruthy();
    expect(screen.getByText('1 new item will be added')).toBeTruthy();
  });
});
