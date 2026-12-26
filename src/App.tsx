import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/routes';
import { bootstrapDB } from '@/lib/db/bootstrap';
import { getCurrentUserId } from '@/lib/db/session';
import { readStoredAuth } from '@/lib/api/client';
import { IS_DEMO } from '@/lib/demo';
import { AppBootContext } from '@/app/BootContext';
import { ErrorScreen } from '@/components/ErrorBoundary';

/** Ανοίγει τη βάση, και σε αυτήν το προφίλ του συνδεδεμένου λογαριασμού. */
async function boot(): Promise<void> {
  if (IS_DEMO) return (await import('@/features/demo/plant')).plantDemo();
  await bootstrapDB();
  const account = readStoredAuth()?.account;
  if (account && account.id !== getCurrentUserId()) {
    const { resumeAccount } = await import('@/lib/api/auth');
    await resumeAccount(account);
  }
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    boot().then(
      () => setReady(true),
      (err: Error) => {
        console.error('[bootstrap]', err);
        setError(err);
      },
    );
  }, []);

  if (error) return <ErrorScreen error={error} kind="dataNotOpened" />;

  return (
    <AppBootContext.Provider value={ready}>
      <RouterProvider router={router} />
    </AppBootContext.Provider>
  );
}
