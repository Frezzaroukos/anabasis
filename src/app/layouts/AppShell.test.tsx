import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import en from '@/i18n/en.json';
import { AppBootContext } from '@/app/BootContext';
import { ActiveWorkoutRoute } from '@/features/workout/ActiveWorkoutRoute';
import type { Workout } from '@/lib/db/types';
import { hasOnboarded, setOnboarded } from '@/lib/onboarding';
import { createMemoryStorage } from '@/test/fakeServer';
import { renderAt } from '@/test/render';
import { AppShell } from './AppShell';

const active = vi.hoisted(() => ({
  workout: null as Partial<Workout> | null | undefined,
  changed: () => {},
}));
vi.mock('@/hooks/useActiveWorkout', async () => {
  const { useEffect, useReducer } = await import('react');
  return {
    useActiveWorkout: () => {
      const [, render] = useReducer((n: number) => n + 1, 0);
      useEffect(() => {
        active.changed = render;
      }, []);
      return active.workout;
    },
  };
});
vi.mock('@/features/workout/components/ActiveWorkoutView', () => ({
  ActiveWorkoutView: ({ onMinimize }: { onMinimize?: () => void }) => (
    <>
      <input aria-label="Kilos" />
      <button onClick={onMinimize}>Minimize</button>
    </>
  ),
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

describe('ανοιχτή προπόνηση', () => {
  const HOUR_MS = 3_600_000;
  const opened = (hoursAgo = 0): Partial<Workout> => {
    const at = new Date(Date.now() - hoursAgo * HOUR_MS).toISOString();
    return { id: 'w1', workout_type: 'Upper', started_at: at, created_at: at };
  };
  const open = (path: string) =>
    renderAt(
      path,
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<p>home</p>} />
          <Route path="history" element={<p>all workouts</p>} />
          <Route path="calendar" element={<p>the calendar</p>} />
          <Route path="workout/active" element={<ActiveWorkoutRoute />} />
        </Route>
      </Routes>,
    );
  const at = () => screen.getByTestId('location').textContent;
  const bar = () => screen.queryByRole('link', { name: /Upper.*Continue/ });

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    setOnboarded();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    active.workout = null;
  });

  it('δεν σκεπάζει την εφαρμογή: η σελίδα και η πλοήγηση μένουν, με μια μπάρα που γυρίζει σε αυτήν', async () => {
    active.workout = opened();
    open('/history');
    expect(await screen.findByText('all workouts')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: en.nav.calendar }).length).toBeGreaterThan(0);

    await waitFor(() => expect(bar()).toBeTruthy());
    fireEvent.click(bar()!);
    expect(at()).toBe('/workout/active');
    expect(await screen.findByRole('textbox', { name: 'Kilos' })).toBeTruthy();
    expect(screen.queryByText('all workouts')).toBeNull();
    expect(bar()).toBeNull();
  });

  it('ό,τι είχε μισογραφτεί μένει, ακόμα κι αν κοιτάξεις άλλη σελίδα', async () => {
    active.workout = opened();
    open('/workout/active');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Kilos' }), {
      target: { value: '82.5' },
    });

    // Μέσα στην προπόνηση δεν υπάρχουν tabs· στον υπολογιστή μένει η πλαϊνή στήλη.
    expect(screen.queryByRole('link', { name: en.nav.calendar })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: en.nav.month }));
    expect(await screen.findByText('the calendar')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Kilos' })).toBeNull();

    await waitFor(() => expect(bar()).toBeTruthy());
    fireEvent.click(bar()!);
    const kilos = screen.getByRole<HTMLInputElement>('textbox', { name: 'Kilos' });
    expect(kilos.value).toBe('82.5');
  });

  it('μαζεύεται και χωρίς προηγούμενη σελίδα', async () => {
    active.workout = opened();
    open('/workout/active');
    fireEvent.click(await screen.findByRole('button', { name: 'Minimize' }));
    expect(await screen.findByText('home')).toBeTruthy();
  });

  it.each([
    [1, '/workout/active'],
    [7, '/'],
  ])('άνοιγμα της εφαρμογής %s ώρες μετά την έναρξη: %s', async (hours, page) => {
    active.workout = opened(hours);
    open('/');
    await act(async () => {});
    expect(at()).toBe(page);
  });

  it('προπόνηση που έρχεται αργότερα από άλλη συσκευή δεν αλλάζει σελίδα', async () => {
    open('/');
    active.workout = opened();
    await act(async () => active.changed());
    expect(at()).toBe('/');
    expect(screen.getByText('home')).toBeTruthy();
  });

  it('χωρίς ανοιχτή προπόνηση η διεύθυνσή της οδηγεί στο ημερολόγιο', async () => {
    open('/workout/active');
    expect(await screen.findByText('the calendar')).toBeTruthy();
    expect(bar()).toBeNull();
  });
});
