import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouteError } from 'react-router-dom';
import { reportLink } from '@/lib/report';
import { Button } from './ui/button';

/** Ένα σφάλμα σε μία σελίδα δεν ρίχνει όλη την εφαρμογή. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <ErrorNotice error={error} onRetry={() => this.setState({ error: null })} />;
  }
}

/** Το αρχείο της σελίδας δεν κατέβηκε. Κάθε browser το λέει αλλιώς. */
const NOT_LOADED = /dynamically imported module|importing a module script failed|preload css/i;

const reload = () => window.location.reload();

export function ErrorNotice({
  error,
  kind = NOT_LOADED.test(error.message) ? 'pageNotLoaded' : 'pageError',
  onRetry = reload,
}: {
  error: Error;
  kind?: 'pageError' | 'pageNotLoaded' | 'dataNotOpened';
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-xl bg-card p-8 text-center shadow-elevated"
    >
      <p className="font-display text-xl font-semibold">{t(`common.${kind}`)}</p>
      <p className="text-sm text-muted-foreground">{t(`common.${kind}Hint`)}</p>
      {kind !== 'pageNotLoaded' && (
        <p className="max-w-full break-words font-mono text-xs text-muted-foreground">
          {error.message}
        </p>
      )}
      {/* Ο browser θυμάται ποιο αρχείο απέτυχε: το ξαναζητά μόνο σε νέα φόρτωση. */}
      <Button className="mt-2" onClick={kind === 'pageNotLoaded' ? reload : onRetry}>
        {t('common.retry')}
      </Button>
      {kind !== 'pageNotLoaded' && (
        <a
          href={reportLink(error)}
          className="flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t('common.reportError')}
        </a>
      )}
    </div>
  );
}

/** Όταν δεν έμεινε τίποτα άλλο να δείξουμε: ολόκληρη η οθόνη, αντί για λευκή σελίδα. */
export function ErrorScreen(props: { error: Error; kind?: 'dataNotOpened' }) {
  return (
    <main className="safe-top safe-bottom grid min-h-dvh place-items-center p-5">
      <ErrorNotice {...props} />
    </main>
  );
}

/** Για ό,τι σκάσει έξω από τις σελίδες: το πλαίσιο της εφαρμογής ή η είσοδος. */
export function RouteError() {
  return <ErrorScreen error={useRouteError() as Error} />;
}
