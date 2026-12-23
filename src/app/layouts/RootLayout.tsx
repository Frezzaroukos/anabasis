import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppBootReady } from '@/app/BootContext';
import { PageFallback } from '@/app/PageFallback';
import { isInstalledApp, isPublicPath, opensWithoutPlan } from '@/app/routeAccess';
import { useSessionServices } from '@/app/useSessionServices';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { landingPath } from '@/i18n';
import { hasAccess, useAccount } from '@/lib/api/session';
import { AppShell } from './AppShell';
import { PublicShell } from './PublicShell';

const PlansPage = lazy(() =>
  import('@/features/account/PlansPage').then((m) => ({ default: m.PlansPage })),
);

/** Τόσο αφήνουμε ανοιχτή μια προπόνηση που άρχισε πριν λήξει η πρόσβαση. */
const FINISH_WORKOUT_MS = 6 * 60 * 60_000;

/**
 * Τρεις καταστάσεις, ένα σημείο που αποφασίζει: επισκέπτης, συνδεδεμένος χωρίς
 * πρόσβαση, συνδεδεμένος με πρόσβαση. Τον πραγματικό έλεγχο τον κάνει ο server·
 * εδώ διαλέγουμε μόνο τι θα δει ο χρήστης.
 */
export function RootLayout() {
  const account = useAccount();
  const ready = useAppBootReady();
  const { pathname, search } = useLocation();
  // Στο /login η είσοδος κάνει δικό της πλήρες sync· τα υπόλοιπα ξεκινούν μετά.
  useSessionServices(pathname === '/login' ? undefined : account?.id, ready);

  if (pathname === '/login') {
    return (
      <Suspense fallback={<PageFallback />}>
        <Outlet />
      </Suspense>
    );
  }
  if (!account) {
    if (isPublicPath(pathname)) {
      return (
        <PublicShell>
          <Outlet />
        </PublicShell>
      );
    }
    if (pathname === '/' && !isInstalledApp()) return <ToLanding />;
    const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return <Navigate to={`/login${next}`} replace />;
  }
  if (hasAccess(account)) return <AppShell />;
  return <NoAccess open={opensWithoutPlan(pathname)} ready={ready} />;
}

function ToLanding() {
  useEffect(() => {
    window.location.replace(landingPath());
  }, []);
  return <PageFallback />;
}

function NoAccess({ open, ready }: { open: boolean; ready: boolean }) {
  const active = useActiveWorkout();
  if (!ready || active === undefined) return <PageFallback />;
  // Όποιος έχει μπάρα στα χέρια του τελειώνει την προπόνηση και πληρώνει μετά.
  if (active && Date.now() - Date.parse(active.started_at) < FINISH_WORKOUT_MS) {
    return <AppShell />;
  }
  return <PublicShell>{open ? <Outlet /> : <PlansPage />}</PublicShell>;
}
