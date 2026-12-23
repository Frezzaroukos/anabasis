import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import en from '@/i18n/en.json';
import { SettingsPage } from './SettingsPage';
import { exportAll, importAll } from '@/lib/db/queries';
import { testAccount } from '@/test/render';

vi.mock('@/lib/api/session', async (original) => ({
  ...(await original<typeof import('@/lib/api/session')>()),
  useAccount: () => testAccount({ email: 'me@example.com' }),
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

function renderHub() {
  return render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('SettingsPage — hub', () => {
  it('δείχνει κάθε ομάδα ρυθμίσεων ως σύνδεσμο', async () => {
    renderHub();
    await waitFor(() => expect(screen.getByText('Settings')).toBeTruthy());

    const links = Object.fromEntries(
      screen.getAllByRole('link').map((a) => [a.textContent ?? '', a.getAttribute('href')]),
    );
    const hrefFor = (label: string) =>
      Object.entries(links).find(([text]) => text.startsWith(label))?.[1];

    expect(hrefFor('me@example.com')).toBe('/settings/account');
    expect(hrefFor('Appearance')).toBe('/settings/appearance');
    expect(hrefFor('Training')).toBe('/settings/training');
    expect(hrefFor('Data & backups')).toBe('/settings/data');
    expect(hrefFor('About & share')).toBe('/settings/about');
  });

  it('από εδώ ανοίγει και η βιβλιοθήκη ασκήσεων και δραστηριοτήτων', async () => {
    renderHub();
    await waitFor(() => expect(screen.getByText('Your library')).toBeTruthy());
    expect(screen.getByText('Exercise library')).toBeTruthy();
    expect(screen.getByText('Activities')).toBeTruthy();
  });

  it('δείχνει με ποιο email είσαι συνδεδεμένος', async () => {
    renderHub();
    expect(await screen.findByText('me@example.com')).toBeTruthy();
  });
});

describe('export / import', () => {
  it('παράγει έγκυρο backup που γίνεται import πίσω', async () => {
    const json = await exportAll();
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe('anabasis-backup');
    expect(parsed.version).toBe(3);
    expect(parsed.scope).toBe('device');
    expect(parsed.data).toBeTruthy();

    const res = await importAll(json);
    expect(res.ok).toBe(true);
  });

  it('απορρίπτει σκουπίδια χωρίς να πετάξει', async () => {
    expect((await importAll('οχι json')).ok).toBe(false);
    expect((await importAll('{"format":"other"}')).ok).toBe(false);
  });
});
