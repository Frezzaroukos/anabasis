import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Search, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCommandMenu } from '@/components/CommandMenu';
import { useAccount } from '@/lib/api/session';
import { cn } from '@/lib/utils';
import { hubWithPage } from './navItems';

const iconButton =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Οι σελίδες ενός χώρου ως τίτλοι στη σειρά: ο μεγάλος τίτλος είναι και η πλοήγηση.
 * Μόνο στο κινητό· στον υπολογιστή τις δείχνει όλες η πλαϊνή στήλη.
 */
export function HubTabs() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { open: openSearch, copy } = useCommandMenu();
  const requests = useAccount()?.friend_requests ?? 0;
  const hub = hubWithPage(pathname);
  const row = useRef<HTMLUListElement>(null);

  // Σε στενή οθόνη ο ενεργός τίτλος μπορεί να είναι έξω από το κάδρο.
  useEffect(() => {
    row.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  if (!hub) return null;
  return (
    <nav
      aria-label={t(hub.labelKey)}
      className="flex items-center gap-1 pl-5 pr-2 pt-3 safe-top md:hidden"
    >
      <ul
        ref={row}
        className="flex min-w-0 flex-1 gap-4.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {hub.pages.map(({ to, labelKey }) => (
          <li key={to} className="shrink-0">
            <NavLink
              to={to}
              end
              replace
              className={({ isActive }) =>
                cn(
                  'relative flex min-h-11 items-center rounded-md font-display text-[1.3rem] font-bold tracking-tight transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  isActive ? 'text-foreground' : 'text-muted-foreground/65 hover:text-foreground',
                )
              }
            >
              {t(labelKey)}
              {to === '/friends' && requests > 0 && <Badge count={requests} />}
            </NavLink>
          </li>
        ))}
      </ul>
      {hub.to === '/me' ? (
        <NavLink to="/settings" aria-label={t('nav.settings')} className={iconButton}>
          <Settings className="h-5.5 w-5.5" aria-hidden />
        </NavLink>
      ) : (
        <button type="button" onClick={openSearch} aria-label={copy.search} className={iconButton}>
          <Search className="h-5.5 w-5.5" aria-hidden />
        </button>
      )}
    </nav>
  );
}

/** Πόσοι περιμένουν απάντηση. */
export function Badge({ count, className }: { count: number; className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      aria-label={t('friends.waiting', { count })}
      className={cn(
        'ml-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1.5 font-sans text-xs font-bold leading-none tracking-normal text-[hsl(249_39%_14%)]',
        className,
      )}
    >
      {count}
    </span>
  );
}
