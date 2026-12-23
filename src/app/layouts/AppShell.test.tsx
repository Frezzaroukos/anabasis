import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import en from '@/i18n/en.json';
import { AppBootContext } from '@/app/BootContext';
import { hasOnboarded, setOnboarded } from '@/lib/onboarding';
import { createMemoryStorage } from '@/test/fakeServer';
import { AppShell } from './AppShell';

vi.mock('@/hooks/useActiveWorkout', () => ({ useActiveWorkout: () => null }));

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});


function renderShell(ready: boolean) {
  return render(
    <I18nextProvider i18n={i18next}>
      <AppBootContext.Provider value={ready}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<p>Database-backed page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AppBootContext.Provider>
    </I18nextProvider>,
  );
}

describe('AppShell boot rendering', () => {
  it('shows the shared shell while keeping route content gated until bootstrap completes', () => {
    const view = renderShell(false);

    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.queryByText('Database-backed page')).toBeNull();

    view.rerender(
      <I18nextProvider i18n={i18next}>
        <AppBootContext.Provider value>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<p>Database-backed page</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AppBootContext.Provider>
      </I18nextProvider>,
    );

    expect(screen.getByText('Database-backed page')).toBeTruthy();
  });

  it('παρέχει skip-to-content link που στοχεύει το <main>', () => {
    renderShell(true);
    const skip = screen.getByRole('link', { name: en.common.skipToContent });
    expect(skip.getAttribute('href')).toBe('#main');
    // Ο στόχος υπάρχει και είναι το landmark <main>.
    const main = screen.getByRole('main');
    expect(main.id).toBe('main');
  });
});

describe('πρώτο άνοιγμα', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('νέος λογαριασμός: στήσιμο με τη σημείωση ασφάλειας μέσα του, και μετά η εφαρμογή', async () => {
    renderShell(true);
    const start = await screen.findByRole('button', { name: en.onboarding.start });
    expect(screen.queryByText(en.legal.safety.banner)).toBeNull();

    fireEvent.click(start);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(hasOnboarded()).toBe(true);
    // Τη δέχτηκε μόλις τώρα: δεν την ξαναβλέπει ως ειδοποίηση.
    expect(screen.queryByText(en.legal.safety.banner)).toBeNull();
    expect(screen.getByText('Database-backed page')).toBeTruthy();
  });

  it('όποιος έχει στήσει ήδη δεν ξαναβλέπει την οθόνη', async () => {
    setOnboarded();
    renderShell(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
