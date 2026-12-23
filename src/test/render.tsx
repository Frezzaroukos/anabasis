/** Στήσιμο για tests σελίδων: πραγματικά αγγλικά κείμενα και router στη μνήμη. */
import { render } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppBootContext } from '@/app/BootContext';
import en from '@/i18n/en.json';
import type { Account } from '@/lib/api/types';

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: en } },
  interpolation: { escapeValue: false },
});

// eslint-disable-next-line react-refresh/only-export-components -- τα tests δεν έχουν hot reload
function Location() {
  const { pathname, search } = useLocation();
  return <p data-testid="location">{pathname + search}</p>;
}

export function renderAt(path: string, ui: React.ReactNode, { ready = true } = {}) {
  return render(
    <I18nextProvider i18n={i18n}>
      <AppBootContext.Provider value={ready}>
        <MemoryRouter initialEntries={[path]}>
          {ui}
          <Location />
        </MemoryRouter>
      </AppBootContext.Provider>
    </I18nextProvider>,
  );
}

export function testAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    email: 'user@example.com',
    role: 'user',
    created_at: '2026-12-01T00:00:00.000Z',
    auth_provider: 'email',
    password_set: false,
    plan: 'free',
    plan_expires_at: null,
    plan_active: false,
    access: { allowed: true, level: 'trial', until: '2026-12-31T00:00:00.000Z' },
    ...overrides,
  };
}
