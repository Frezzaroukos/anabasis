import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useHistoryNav } from '@/hooks/useHistoryNav';
import { hubWithPage } from './navItems';
import { parentRouteOf } from './parentRoute';

const button =
  'flex h-11 items-center rounded-full text-[15px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Πίσω και μπροστά, στις σελίδες βάθους. Στην εγκατεστημένη εφαρμογή δεν υπάρχει κουμπί
 * του browser, και στο iPhone ούτε η κίνηση από την άκρη.
 */
export function NavBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { canGoBack, canGoForward, goBack, goForward } = useHistoryNav();

  if (pathname === '/' || hubWithPage(pathname)) return null;
  const parent = parentRouteOf(pathname);
  const back = canGoBack
    ? { label: t('nav.back'), go: goBack }
    : { label: t(parent?.labelKey ?? 'nav.today'), go: () => navigate(parent?.to ?? '/') };

  return (
    <header className="sticky top-0 z-30 bg-background/85 backdrop-blur-lg safe-top">
      <div className="mx-auto flex w-full max-w-md items-center justify-between px-3 md:max-w-4xl md:px-6 lg:max-w-5xl">
        <button type="button" onClick={back.go} className={`${button} gap-0.5 pl-1 pr-3`}>
          <ChevronLeft className="h-5 w-5 shrink-0" aria-hidden />
          <span className="max-w-48 truncate">{back.label}</span>
        </button>
        {canGoForward && (
          <button
            type="button"
            onClick={goForward}
            aria-label={t('nav.forward')}
            className={`${button} w-11 justify-center`}
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>
    </header>
  );
}
