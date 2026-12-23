import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { initI18n } from '@/i18n';
import { router } from '@/app/routes';
import { ErrorBoundary, RouteError } from './ErrorBoundary';

let failure: Error | null;
function Page() {
  if (failure) throw failure;
  return <p>the page</p>;
}

beforeAll(() => initI18n());
beforeEach(() => {
  // Η React γράφει κάθε σφάλμα που πιάνει ένα boundary· εδώ τα προκαλούμε εμείς.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('σφάλμα σε μία σελίδα', () => {
  it('το «δοκίμασε ξανά» την ξαναζωγραφίζει', () => {
    failure = new Error('x is undefined');
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Something went wrong on this page')).toBeTruthy();
    // Χρήσιμο σε όποιον μας στείλει φωτογραφία της οθόνης.
    expect(screen.getByText('x is undefined')).toBeTruthy();

    failure = null;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('the page')).toBeTruthy();
  });

  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/BodyPage-1.js', // Chrome
    'error loading dynamically imported module: https://x/assets/BodyPage-1.js', // Firefox
    'Importing a module script failed.', // Safari
  ])('σελίδα που δεν κατέβηκε: ανθρώπινο μήνυμα και νέα φόρτωση (%s)', (message) => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    failure = new Error(message);
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText("This page didn't load")).toBeTruthy();
    expect(screen.queryByText(message)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('ό,τι σκάσει έξω από τις σελίδες δεν αφήνει λευκή οθόνη', async () => {
    expect(router.routes[0]!.hasErrorBoundary).toBe(true);
    failure = new Error('the shell broke');
    const routes = [{ path: '/', element: <Page />, errorElement: <RouteError /> }];
    render(<RouterProvider router={createMemoryRouter(routes)} />);
    expect(await screen.findByText('the shell broke')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
