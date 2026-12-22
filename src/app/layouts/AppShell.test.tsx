import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import en from '@/i18n/en.json';
import { AppBootContext } from '@/app/BootContext';
import { AppShell } from './AppShell';

vi.mock('@/hooks/useActiveWorkout', () => ({ useActiveWorkout: () => null }));

// Mock αντί για localStorage: σε νεότερο Node το window.localStorage λείπει στα tests.
const onboarding = vi.hoisted(() => ({ done: true }));
vi.mock('@/lib/onboarding', () => ({
  ONBOARDING_STORAGE_KEY: 'anabasis.onboarded',
  hasOnboarded: () => onboarding.done,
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

describe('AppShell onboarding', () => {
  afterEach(() => {
    onboarding.done = true;
  });

  function renderAt(path: string) {
    onboarding.done = false;
    return render(
      <I18nextProvider i18n={i18next}>
        <AppBootContext.Provider value>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="*" element={<Link to="/elsewhere">Leave page</Link>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AppBootContext.Provider>
      </I18nextProvider>,
    );
  }

  it.each(['/settings/account', '/settings/account/', '/reset-password'])(
    'δεν καλύπτει το %s, εμφανίζεται μόλις φύγεις από εκεί',
    async (path) => {
      renderAt(path);
      const link = await screen.findByRole('link', { name: 'Leave page' });
      // Δώσε χρόνο στο lazy chunk: χωρίς την εξαίρεση θα είχε εμφανιστεί.
      await import('@/features/onboarding/OnboardingOverlay');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(link);
      expect(await screen.findByRole('dialog')).toBeTruthy();
    },
  );
});
