import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import en from '@/i18n/en.json';
import type { Workout } from '@/lib/db/types';
import { renderAt } from '@/test/render';
import { HubTabs } from './HubTabs';
import { TabBar } from './TabBar';

const state = vi.hoisted(() => ({ workout: null as Partial<Workout> | null, requests: 0 }));
vi.mock('@/hooks/useActiveWorkout', () => ({ useActiveWorkout: () => state.workout }));
vi.mock('@/lib/api/session', () => ({ useAccount: () => ({ friend_requests: state.requests }) }));
vi.mock('@/components/CommandMenu', () => ({
  useCommandMenu: () => ({ open: () => {}, copy: { search: 'Search' } }),
}));
vi.mock('@/features/workout/components/LogSheet', () => ({
  LogSheet: ({ open }: { open: boolean }) => (open ? <p>every way to log</p> : null),
}));

afterEach(() => {
  state.workout = null;
  state.requests = 0;
});

const current = () =>
  screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

describe('μπάρα του κινητού', () => {
  it('ανάβει ένα tab, και σε σελίδα βάθους', () => {
    const { unmount } = renderAt('/', <TabBar />);
    expect(current()).toEqual([en.nav.today]);
    unmount();
    renderAt('/skills/planche', <TabBar />);
    expect(current()).toEqual([en.nav.progress]);
  });

  it('δεν ανάβει κανένα εκτός εφαρμογής', () => {
    renderAt('/help', <TabBar />);
    expect(current()).toEqual([]);
  });

  it('το «+» ανοίγει όλους τους τρόπους καταγραφής', async () => {
    renderAt('/', <TabBar />);
    fireEvent.click(screen.getByRole('button', { name: en.log.open }));
    expect(await screen.findByText('every way to log')).toBeTruthy();
  });

  it('με ανοιχτή προπόνηση γυρίζει σε αυτήν', () => {
    state.workout = { id: 'w1' };
    renderAt('/', <TabBar />);
    const link = screen.getByRole('link', { name: en.dashboard.continueCta });
    expect(link.getAttribute('href')).toBe('/workout/active');
    expect(screen.queryByRole('button', { name: en.log.open })).toBeNull();
  });

  it('δείχνει ότι περιμένουν αιτήματα φιλίας', () => {
    state.requests = 2;
    renderAt('/', <TabBar />);
    expect(screen.getByRole('img', { name: '2 friend requests waiting' })).toBeTruthy();
  });
});

describe('τίτλοι του χώρου', () => {
  it('δείχνει τις σελίδες του και πού βρίσκεσαι', async () => {
    renderAt('/history', <HubTabs />);
    const nav = screen.getByRole('navigation', { name: en.nav.calendar });
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      en.nav.month,
      en.nav.history,
      en.nav.programs,
    ]);
    expect(current()).toEqual([en.nav.history]);
    fireEvent.click(screen.getByRole('link', { name: en.nav.programs }));
    await waitFor(() => expect(current()).toEqual([en.nav.programs]));
  });

  it('στο «Εγώ» έχει τις ρυθμίσεις, αλλού την αναζήτηση', () => {
    const { unmount } = renderAt('/me', <HubTabs />);
    expect(screen.getByRole('link', { name: en.nav.settings })).toBeTruthy();
    unmount();
    renderAt('/goals', <HubTabs />);
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: en.nav.settings })).toBeNull();
  });

  it('λείπει από τις σελίδες βάθους', () => {
    renderAt('/history/w1', <HubTabs />);
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
