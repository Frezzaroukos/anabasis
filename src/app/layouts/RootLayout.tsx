import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppBootReady } from '@/app/BootContext';
import { PageFallback } from '@/app/PageFallback';
import {
  isInstalledApp,
  isPublicPath,
  opensBeforeAgreeing,
  opensWithoutPlan,
} from '@/app/routeAccess';
import { useSessionServices } from '@/app/useSessionServices';
import { DemoStop } from '@/features/demo/DemoBar';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { landingPath } from '@/i18n';
import { accessState, useAccount } from '@/lib/api/session';
import type { Workout } from '@/lib/db/types';
import { IS_DEMO, needsAccount } from '@/lib/demo';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ToastProvider } from '@/components/ui/toast';
import { BodyConsentDialog } from '@/features/body/BodyConsentDialog';
import { AppShell } from './AppShell';
import { PublicShell } from './PublicShell';

const AgreePage = lazy(() => import('./AgreePage').then((m) => ({ default: m.AgreePage })));
const PlansPage = lazy(() =>
  import('@/features/account/PlansPage').then((m) => ({ default: m.PlansPage })),
);
const ContactPage = lazy(() =>
  import('./ContactPage').then((m) => ({ default: m.ContactPage })),
);
const ActiveWorkoutView = lazy(() =>
  import('@/features/workout/components/ActiveWorkoutView').then((m) => ({
    default: m.ActiveWorkoutView,
  })),
);

/**
 * Ένα σημείο που αποφασίζει: επισκέπτης, νέος που δεν έχει δεχτεί τους Όρους, συνδεδεμένος με
 * πρόσβαση, χωρίς πρόσβαση, ή τόσο καιρό χωρίς δίκτυο που πρέπει να ξαναρωτήσουμε. Τον πραγματικό έλεγχο τον κάνει ο server·
 * εδώ διαλέγουμε μόνο τι θα δει ο χρήστης.
 */
export function RootLayout() {
  const account = useAccount();
  const ready = useAppBootReady();
  const { pathname, search } = useLocation();
  // Στο /login η είσοδος κάνει δικό της πλήρες sync· τα υπόλοιπα ξεκινούν μετά.
  useSessionServices(pathname === '/login' ? undefined : account?.id, ready);

  if (IS_DEMO && needsAccount(pathname)) return <AppShell page={<DemoStop />} />;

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
  // Το κενό το λέει μόνο ο server: από παλιά αποθηκευμένη σύνδεση το πεδίο λείπει.
  if (account.agreed_at === null) {
    return (
      <NoAccess open={opensBeforeAgreeing(pathname)} ready={ready}>
        <AgreePage />
      </NoAccess>
    );
  }
  const access = accessState(account);
  if (access === 'yes') return <AppShell />;
  return (
    <NoAccess open={opensWithoutPlan(pathname)} ready={ready}>
      {access === 'ask' ? <ContactPage /> : <PlansPage />}
    </NoAccess>
  );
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

interface NoAccessProps {
  open: boolean;
  ready: boolean;
  /** Τι μπαίνει στη θέση της εφαρμογής. */
  children: React.ReactNode;
}

function NoAccess({ open, ready, children }: NoAccessProps) {
  const active = useActiveWorkout();
  if (!ready || active === undefined) return <PageFallback />;
  if (open) {
    return (
      <PublicShell>
        <Outlet />
      </PublicShell>
    );
  }
  // Όποιος έχει μπάρα στα χέρια του τελειώνει πρώτα την προπόνηση.
  if (active && isStillTraining(active)) return <LastWorkout workout={active} />;
  return <PublicShell>{children}</PublicShell>;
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
        <BodyConsentDialog />
      </main>
    </ToastProvider>
  );
}
