import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BottomTabNav } from '@/components/layout/BottomTabNav';
import { NavBar } from '@/components/layout/NavBar';
import { OfflineBanner } from '@/components/layout/OfflineBanner';
import { SideNav } from '@/components/layout/SideNav';
import { ScrollProgress } from '@/components/layout/ScrollProgress';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { hasOnboarded } from '@/lib/onboarding';
import { SafetyNotice } from '@/features/legal/SafetyNotice';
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

export function AppShell() {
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
  // Στην Αρχική τη θέση της μπάρας την έχει το κουμπί «Συνέχεια προπόνησης».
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

  return (
    <CommandMenuProvider>
      <ToastProvider raised={showBar}>
      {/*
       * Κινητό: μία στήλη με tabs στον πάτο.
       * Tablet/desktop (≥md): πλαϊνή στήλη πλοήγησης + πιο φαρδύ περιεχόμενο.
       * Χωρίς αυτό, σε οθόνη 1440px το app ήταν μια λωρίδα 448px σε μαύρο κενό.
       */}
      <div className="flex min-h-full bg-background">
        {/* Skip link: πρώτο focusable στοιχείο. Αόρατο μέχρι να πάρει focus
            (Tab), ώστε χρήστης πληκτρολογίου/screen-reader να πηδήξει τη nav
            και να πάει κατευθείαν στο <main>. id δέχεται το href="#main". */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-elevated"
        >
          {t('common.skipToContent')}
        </a>
        <ScrollProgress />
        <SideNav />
        {inWorkout ? (
          <Suspense fallback={<PageFallback />}>{bootReady && <Outlet />}</Suspense>
        ) : (
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Κρατά και το safe-area padding του notch — γι' αυτό δεν είναι πια
              στο <main>: αλλιώς θα μετριόταν δύο φορές. */}
          <NavBar />
          <main
            id="main"
            tabIndex={-1}
            className={cn(
              'mx-auto w-full max-w-md flex-1 px-5 pt-6 outline-hidden md:max-w-4xl md:px-8 lg:max-w-5xl',
              // Η τελευταία γραμμή της σελίδας μένει πάνω από tabs και μπάρα προπόνησης.
              showBar ? 'pb-[calc(var(--tabs)+5.75rem)]' : 'pb-[calc(var(--tabs)+2.5rem)]',
            )}
          >
            <div className="mb-4 empty:mb-0">
              <OfflineBanner />
            </div>
            {!showOnboarding && <SafetyNotice />}
            {bootReady ? (
              <ErrorBoundary key={pathname}>
                <Suspense fallback={<PageFallback />}>
                  {/*
                    Σύντομη θεατρική είσοδος σελίδας: fade + 8px ανάβαση σε
                    ~280ms (key={pathname} ξεκινά ΜΙΑ φορά ανά διαδρομή). Χωρίς
                    κλιμάκωση/layout shift· με reduced-motion γίνεται απλό fade.
                  */}
                  <div key={pathname} className="animate-page-enter">
                    <Outlet />
                  </div>
                </Suspense>
              </ErrorBoundary>
            ) : <PageFallback />}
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
            className="fixed inset-x-0 bottom-(--tabs) top-0 z-40 outline-hidden md:left-56 lg:left-60"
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
        <BottomTabNav />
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
