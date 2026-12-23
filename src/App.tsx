import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/routes';
import { bootstrapDB } from '@/lib/db';
import { getCurrentUserId } from '@/lib/db/session';
import { readStoredAuth } from '@/lib/api/client';
import { AppBootContext } from '@/app/BootContext';

/** Ανοίγει τη βάση, και σε αυτήν το προφίλ του συνδεδεμένου λογαριασμού. */
async function boot(): Promise<void> {
  await bootstrapDB();
  const account = readStoredAuth()?.account;
  if (account && account.id !== getCurrentUserId()) {
    const { resumeAccount } = await import('@/lib/api/auth');
    await resumeAccount(account);
  }
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    boot().then(
      () => setReady(true),
      (err: unknown) => {
        console.error('[bootstrap]', err);
        setError(err instanceof Error ? err.message : 'Unknown DB error');
      },
    );
  }, []);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center">
        <div>
          <p className="text-sm font-semibold text-destructive">DB error</p>
          <p className="mt-2 text-xs text-muted-foreground">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <AppBootContext.Provider value={ready}>
      <RouterProvider router={router} />
    </AppBootContext.Provider>
  );
}
