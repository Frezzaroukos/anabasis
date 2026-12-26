import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HubTabs } from '@/components/layout/HubTabs';
import { NavBar } from '@/components/layout/NavBar';
import { OfflineBanner } from '@/components/layout/OfflineBanner';
import { SideNav } from '@/components/layout/SideNav';
import { SyncNotice } from '@/components/layout/SyncNotice';
import { TabBar } from '@/components/layout/TabBar';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { hasOnboarded } from '@/lib/onboarding';
import { DemoBar } from '@/features/demo/DemoBar';
import { IS_DEMO } from '@/lib/demo';
import { BodyConsentDialog } from '@/features/body/BodyConsentDialog';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { useHistoryNav } from '@/hooks/useHistoryNav';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { useAppBootReady } from '@/app/BootContext';
import { PageFallback } from '@/app/PageFallback';
import { CommandMenuProvider } from '@/components/CommandMenu';
import { ToastProvider } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

/** Χρειάζεται μία φορά, σε νέο λογαριασμό· lazy ώστε να μην το κατεβάζουν οι υπόλοιποι. */
const OnboardingOverlay = lazy(() =>
  import('@/features/onboarding/OnboardingOverlay').then((m) => ({
    default: m.OnboardingOverlay,
  })),
);

/**
 * Ο logger είναι βαρύς (σετ/πιάτα/quick-log/sheets) και χρειάζεται ΜΟΝΟ όταν
 * υπάρχει ενεργή προπόνηση. Lazy ώστε το entry chunk της Αρχικής να μην τον
 * κατεβάζει — και μαζί του ό,τι τραβά (queries, workout components).
 */
const ActiveWorkoutView = lazy(() =>
  import('@/features/workout/components/ActiveWorkoutView').then((m) => ({
    default: m.ActiveWorkoutView,
  })),
);
const WorkoutBar = lazy(() =>
  import('@/features/workout/components/WorkoutBar').then((m) => ({ default: m.WorkoutBar })),
);

const WORKOUT = '/workout/active';

/** `page`: στη θέση της σελίδας που ζητήθηκε. */
export function AppShell({ page = <Outlet /> }: { page?: React.ReactNode }) {
  const { t } = useTranslation();
  const bootReady = useAppBootReady();
  const active = useActiveWorkout();
  const [showOnboarding, setShowOnboarding] = useState(() => !hasOnboarded());
  // key ανά διαδρομή → το boundary ξεκαθαρίζει το σφάλμα όταν αλλάζεις σελίδα,
  // αλλιώς μια σπασμένη σελίδα θα έμενε σπασμένη και μετά την πλοήγηση.
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const { canGoBack, goBack } = useHistoryNav();

  const inWorkout = pathname === WORKOUT;
  // Στην αρχική τη θέση της μπάρας την έχει η κάρτα της ημέρας.
  const showBar = active != null && !inWorkout && pathname !== '/';
  const [workoutOpened, setWorkoutOpened] = useState(false);
  if (inWorkout && !workoutOpened) setWorkoutOpened(true);

  // Άνοιγμα της εφαρμογής ανάμεσα σε δύο σετ: κατευθείαν στην καταγραφή. Μετράει μόνο η
  // πρώτη απάντηση της βάσης· αργότερα μια προπόνηση μπορεί να έρθει από άλλη συσκευή,
  // και τότε δεν αλλάζουμε σελίδα κάτω από τα χέρια του χρήστη.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !bootReady || active === undefined) return;
    started.current = true;
    if (active && isStillTraining(active) && pathname === '/') navigate(WORKOUT);
  }, [active, bootReady, navigate, pathname]);

  useEffect(() => {
    if (!hash && (window.scrollX !== 0 || window.scrollY !== 0)) window.scrollTo(0, 0);
  }, [pathname, hash]);

  // Ο ουρανός ζει στο κέλυφος, για να περνά πίσω και από τους τίτλους. Καθαρός όπου
  // υπάρχει βουνό, αχνός παντού αλλού.
  const hasMountain = pathname === '/' || pathname === '/me';

  return (
    <CommandMenuProvider>
      <ToastProvider raised={showBar}>
        <div className="flex min-h-full bg-background">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-primary focus:px-5 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-elevated"
          >
            {t('common.skipToContent')}
          </a>
          <SideNav />
          {inWorkout ? (
            <Suspense fallback={<PageFallback />}>{bootReady && <Outlet />}</Suspense>
          ) : (
            <div className="relative isolate flex min-w-0 flex-1 flex-col">
              <div
                aria-hidden
                className={cn(
                  'pointer-events-none absolute inset-x-0 top-0 -z-10 [background:var(--sky)]',
                  hasMountain
                    ? 'h-[31rem] [mask-image:linear-gradient(#000_66%,transparent)] md:h-[36rem]'
                    : 'h-60 opacity-45 [mask-image:linear-gradient(#000,transparent)] dark:opacity-60',
                )}
              />
              {IS_DEMO && <DemoBar />}
              <NavBar />
              <HubTabs />
              <main
                id="main"
                tabIndex={-1}
                className={cn(
                  'mx-auto w-full max-w-md flex-1 px-5 outline-hidden md:max-w-4xl md:px-8 md:pt-8 lg:max-w-5xl',
                  pathname === '/' ? 'pt-[calc(1.25rem+env(safe-area-inset-top))]' : 'pt-3',
                  // Η τελευταία γραμμή της σελίδας μένει πάνω από tabs και μπάρα προπόνησης.
                  showBar ? 'pb-[calc(var(--tabs)+5rem)]' : 'pb-[calc(var(--tabs)+1.75rem)]',
                )}
              >
                <div className="mb-4 empty:mb-0">
                  <OfflineBanner />
                  <SyncNotice />
                </div>
                {bootReady ? (
                  <ErrorBoundary key={pathname}>
                    <Suspense fallback={<PageFallback />}>
                      <div key={pathname} className="animate-page-enter">
                        {page}
                      </div>
                    </Suspense>
                  </ErrorBoundary>
                ) : (
                  <PageFallback />
                )}
              </main>
            </div>
          )}
          {/* Μένει στημένη και κρυμμένη όσο κοιτάς άλλη σελίδα: ό,τι είχες μισογράψει,
              το χρονόμετρο και η ανάπαυση συνεχίζουν από εκεί που ήταν. */}
          {active != null && workoutOpened && (
            <main
              id={inWorkout ? 'main' : undefined}
              hidden={!inWorkout}
              tabIndex={-1}
              className="fixed inset-0 z-40 outline-hidden md:left-56 lg:left-60"
            >
              <ErrorBoundary>
                <Suspense fallback={<PageFallback />}>
                  <ActiveWorkoutView
                    key={active.id}
                    workout={active}
                    visible={inWorkout}
                    onMinimize={() => (canGoBack ? goBack() : navigate('/'))}
                  />
                </Suspense>
              </ErrorBoundary>
            </main>
          )}
          {showBar && (
            <Suspense fallback={null}>
              <WorkoutBar workout={active} />
            </Suspense>
          )}
          {/* Μέσα στην προπόνηση όλη η οθόνη είναι της καταγραφής. */}
          {!inWorkout && <TabBar />}
          <BodyConsentDialog />
          {showOnboarding && bootReady && (
            <Suspense fallback={null}>
              <OnboardingOverlay onDone={() => setShowOnboarding(false)} />
            </Suspense>
          )}
        </div>
      </ToastProvider>
    </CommandMenuProvider>
  );
}
