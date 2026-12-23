import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppBootReady } from '@/app/BootContext';
import { PageFallback } from '@/app/PageFallback';
import { isInstalledApp, isPublicPath, opensWithoutPlan } from '@/app/routeAccess';
import { useSessionServices } from '@/app/useSessionServices';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { landingPath } from '@/i18n';
import { hasAccess, useAccount } from '@/lib/api/session';
import type { Workout } from '@/lib/db/types';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ToastProvider } from '@/components/ui/toast';
import { AppShell } from './AppShell';
import { PublicShell } from './PublicShell';

const PlansPage = lazy(() =>
  import('@/features/account/PlansPage').then((m) => ({ default: m.PlansPage })),
);
const ActiveWorkoutView = lazy(() =>
  import('@/features/workout/components/ActiveWorkoutView').then((m) => ({
    default: m.ActiveWorkoutView,
  })),
);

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

/** Το landing δεν αποθηκεύεται στη συσκευή: αν δεν απαντά, ανοίγει η σύνδεση αντί για σελίδα λάθους. */
function ToLanding() {
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    const landing = landingPath();
    fetch(landing, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then(
      () => window.location.replace(landing),
      () => setUnreachable(true),
    );
  }, []);
  return unreachable ? <Navigate to="/login" replace /> : <PageFallback />;
}

function NoAccess({ open, ready }: { open: boolean; ready: boolean }) {
  const active = useActiveWorkout();
  if (!ready || active === undefined) return <PageFallback />;
  if (open) {
    return (
      <PublicShell>
        <Outlet />
      </PublicShell>
    );
  }
  // Όποιος έχει μπάρα στα χέρια του τελειώνει την προπόνηση και πληρώνει μετά.
  if (active && isStillTraining(active)) return <LastWorkout workout={active} />;
  return (
    <PublicShell>
      <PlansPage />
    </PublicShell>
  );
}

/** Μόνο η καταγραφή, χωρίς την υπόλοιπη εφαρμογή γύρω της. */
function LastWorkout({ workout }: { workout: Workout }) {
  return (
    <ToastProvider>
      <main id="main" className="fixed inset-0">
        <ErrorBoundary>
          <Suspense fallback={<PageFallback />}>
            <ActiveWorkoutView workout={workout} />
          </Suspense>
        </ErrorBoundary>
      </main>
    </ToastProvider>
  );
}
