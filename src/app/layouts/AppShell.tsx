import { lazy, Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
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
import { useAppBootReady } from '@/app/BootContext';
import { Spinner } from '@/components/ui/spinner';
import { CommandMenuProvider } from '@/components/CommandMenu';
import { ToastProvider } from '@/components/ui/toast';

/**
 * Το onboarding είναι full-screen overlay που χρειάζεται μόνο στην πρώτη
 * επίσκεψη. Lazy + gate στο localStorage ώστε οι υπόλοιπες επισκέψεις να μην
 * κατεβάζουν καθόλου το chunk του.
 */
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

/**
 * Σελίδες σύνδεσης/επαναφοράς κωδικού: όποιος έρχεται εδώ (συχνά από link σε
 * email, σε νέα συσκευή) θέλει να μπει στον λογαριασμό του. Το onboarding
 * περιμένει μέχρι να φύγει από αυτές.
 */
const ONBOARDING_EXEMPT_PATHS = new Set(['/settings/account', '/reset-password']);

/** Διακριτικό placeholder όσο φορτώνει ένα lazy route chunk. */
function PageFallback() {
  return (
    <div className="flex animate-in fade-in items-center justify-center py-20 duration-300">
      <Spinner className="h-6 w-6 border-border border-t-primary text-primary" />
    </div>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const bootReady = useAppBootReady();
  const active = useActiveWorkout();
  const hasActive = active != null;
  const [showOnboarding] = useState(() => !hasOnboarded());
  // key ανά διαδρομή → το boundary ξεκαθαρίζει το σφάλμα όταν αλλάζεις σελίδα,
  // αλλιώς μια σπασμένη σελίδα θα έμενε σπασμένη και μετά την πλοήγηση.
  const { pathname, hash } = useLocation();

  const onboardingExempt = ONBOARDING_EXEMPT_PATHS.has(pathname.replace(/\/+$/, ''));

  useEffect(() => {
    if (!hash && (window.scrollX !== 0 || window.scrollY !== 0)) window.scrollTo(0, 0);
  }, [pathname, hash]);

  return (
    <CommandMenuProvider>
      <ToastProvider>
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
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Κρατά και το safe-area padding του notch — γι' αυτό δεν είναι πια
              στο <main>: αλλιώς θα μετριόταν δύο φορές. */}
          <NavBar />
          {/*
            Το bottom nav έχει δικό του safe-bottom, οπότε σε συσκευή με home
            indicator είναι ψηλότερο από 6rem — σκέτο pb-24 έκρυβε την τελευταία
            γραμμή κάθε σελίδας.
          */}
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-md flex-1 px-5 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 outline-hidden md:max-w-4xl md:px-8 md:pb-10 lg:max-w-5xl"
          >
            <div className="mb-4 empty:mb-0">
              <OfflineBanner />
            </div>
            <SafetyNotice />
            {bootReady ? (
              <ErrorBoundary
                key={pathname}
                message={t('common.pageError')}
                retryLabel={t('common.retry')}
              >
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
        {!hasActive && <BottomTabNav />}
        {active != null && (
          <Suspense fallback={null}>
            <ActiveWorkoutView workout={active} />
          </Suspense>
        )}
        {showOnboarding && !onboardingExempt && (
          <Suspense fallback={null}>
            <OnboardingOverlay />
          </Suspense>
        )}
      </div>
      </ToastProvider>
    </CommandMenuProvider>
  );
}
