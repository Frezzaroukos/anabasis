import { Suspense } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAccount } from '@/lib/api/session';
import { PageFallback } from '@/app/PageFallback';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { Wordmark } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { ToastProvider } from '@/components/ui/toast';

const FOOTER = [
  ['/legal/terms', 'legal.terms.title'],
  ['/legal/privacy', 'legal.privacy.title'],
  ['/legal/refund', 'legal.refund.title'],
  ['/legal/safety', 'legal.safety.title'],
  ['/withdraw', 'withdraw.link'],
  ['/help', 'help.title'],
] as const;

/**
 * Το πλαίσιο για ό,τι βλέπει κάποιος χωρίς πρόσβαση στην εφαρμογή: νομικά,
 * βοήθεια, δημόσια προφίλ και η σελίδα με τα πλάνα.
 */
export function PublicShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const account = useAccount();
  const { pathname } = useLocation();

  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className="safe-top border-b border-border/60">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-3 px-5 md:px-8">
          <Link
            to="/"
            className="flex min-h-11 items-center rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Wordmark className="max-[22.4rem]:[&>span]:hidden" />
          </Link>
          <div className="flex items-center gap-1 sm:gap-3">
            <LanguageSwitch />
            <Button asChild size="sm" variant="outline">
              <Link to={account ? '/settings/account' : '/login'}>
                {t(account ? 'account.title' : 'login.signIn')}
              </Link>
            </Button>
          </div>
        </div>
      </header>
      {/* Μαζί, αλλιώς το υποσέλιδο φαινόταν ψηλά και πηδούσε κάτω μόλις φόρτωνε η σελίδα. */}
      <Suspense fallback={<PageFallback />}>
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-5 py-8 md:px-8 md:py-12">
          <ErrorBoundary key={pathname}>
            <ToastProvider>{children}</ToastProvider>
          </ErrorBoundary>
        </main>
        <footer className="safe-bottom border-t border-border/60">
          <nav className="mx-auto flex w-full max-w-5xl flex-wrap gap-x-5 px-5 py-4 text-sm text-muted-foreground md:px-8">
            {FOOTER.map(([to, label]) => (
              <Link
                key={to}
                to={to}
                className="flex min-h-11 items-center hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t(label)}
              </Link>
            ))}
          </nav>
        </footer>
      </Suspense>
    </div>
  );
}
