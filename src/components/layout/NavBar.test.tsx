import { beforeAll, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import en from '@/i18n/en.json';
import { NavBar } from './NavBar';
import { parentRouteOf } from './parentRoute';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

function Probe() {
  return <span data-testid="here">{useLocation().pathname}</span>;
}

function renderAt(path: string) {
  return render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter initialEntries={[path]}>
        <NavBar />
        <Routes>
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('parentRouteOf', () => {
  it('δίνει γονέα σε σελίδες βάθους', () => {
    expect(parentRouteOf('/exercises/abc')?.to).toBe('/exercises');
    expect(parentRouteOf('/skills/planche')?.to).toBe('/skills');
    expect(parentRouteOf('/history/w1')?.to).toBe('/history');
    expect(parentRouteOf('/programs/p1')?.to).toBe('/programs');
    expect(parentRouteOf('/settings/account')?.to).toBe('/settings');
    expect(parentRouteOf('/admin')?.to).toBe('/settings');
  });

  it('δεν δίνει γονέα στις κύριες σελίδες: εκεί πλοηγούν τα tabs', () => {
    for (const p of ['/', '/calendar', '/progress', '/goals', '/me', '/friends']) {
      expect(parentRouteOf(p)).toBeNull();
    }
  });

  it('οι ρυθμίσεις ανήκουν στο προφίλ και η βιβλιοθήκη στην πρόοδο', () => {
    expect(parentRouteOf('/settings')?.to).toBe('/me');
    expect(parentRouteOf('/exercises')?.to).toBe('/progress');
    expect(parentRouteOf('/u/niki')?.to).toBe('/friends');
  });

  it('αγνοεί trailing slash', () => {
    expect(parentRouteOf('/exercises/abc/')?.to).toBe('/exercises');
  });
});

describe('NavBar', () => {
  it('σε deep link (χωρίς ιστορικό) πέφτει στον γονέα και πλοηγεί εκεί', () => {
    renderAt('/exercises/abc');
    fireEvent.click(screen.getByRole('button', { name: en.exercises.title }));
    expect(screen.getByTestId('here').textContent).toBe('/exercises');
  });

  it('λείπει από τις κύριες σελίδες: τον τίτλο τους τον γράφουν τα tabs', () => {
    for (const path of ['/', '/calendar', '/me']) {
      const { container, unmount } = renderAt(path);
      expect(container.querySelector('header')).toBeNull();
      unmount();
    }
  });

  it('δεν δείχνει «μπροστά» όταν δεν υπάρχει τίποτα μπροστά', () => {
    renderAt('/history/w1');
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
  });
});
