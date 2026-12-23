import { NavLink, useLocation } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Wordmark } from '@/components/Logo';
import { commandShortcut, useCommandMenu } from '@/components/CommandMenu';
import { useAccount } from '@/lib/api/session';
import { cn } from '@/lib/utils';
import { Badge } from './HubTabs';
import { hubOf, HUBS, SETTINGS_PAGE, type NavPage } from './navItems';
import { LogButton } from './TabBar';

const focus =
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card';

/** Tablet και υπολογιστής: όλες οι σελίδες ορατές μαζί, ομαδοποιημένες όπως στο κινητό. */
export function SideNav() {
  const { t } = useTranslation();
  const { open, copy } = useCommandMenu();
  const { pathname } = useLocation();
  const requests = useAccount()?.friend_requests ?? 0;
  const [today, ...hubs] = HUBS;

  return (
    <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col gap-5 overflow-y-auto bg-card px-3 py-6 md:flex lg:w-60">
      <div className="px-3">
        <Wordmark />
      </div>
      <LogButton
        withLabel
        className={cn(
          'flex h-12 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold transition hover:opacity-90 active:scale-[0.98]',
          focus,
        )}
      />
      <button
        type="button"
        onClick={open}
        aria-keyshortcuts="Control+K Meta+K"
        className={cn(
          'flex min-h-10 items-center gap-2 rounded-full bg-elevated px-4 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground tap:min-h-11',
          focus,
        )}
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{copy.search}</span>
        <kbd aria-hidden className="shrink-0 font-sans text-xs opacity-75">
          {commandShortcut()}
        </kbd>
      </button>

      <nav className="flex flex-col gap-5">
        <SideLink page={today!} active={hubOf(pathname) === today} />
        {hubs.map((hub) => (
          <div key={hub.to} className="flex flex-col gap-0.5">
            <p className="px-3 pb-1 text-[13px] text-muted-foreground">{t(hub.labelKey)}</p>
            {hub.pages.map((page) => (
              <SideLink key={page.to} page={page} badge={page.to === '/friends' ? requests : 0} />
            ))}
            {hub.to === '/me' && <SideLink page={SETTINGS_PAGE} />}
          </div>
        ))}
      </nav>
    </aside>
  );
}

function SideLink({
  page: { to, labelKey, Icon },
  active,
  badge = 0,
}: {
  page: NavPage;
  active?: boolean;
  badge?: number;
}) {
  const { t } = useTranslation();
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        cn(
          'flex min-h-10 items-center gap-3 rounded-full px-3 text-[15px] transition-colors tap:min-h-11',
          focus,
          (active ?? isActive)
            ? 'bg-primary/10 font-semibold text-primary'
            : 'text-foreground/80 hover:bg-accent hover:text-foreground',
        )
      }
    >
      <Icon className="h-4.5 w-4.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{t(labelKey)}</span>
      {badge > 0 && <Badge count={badge} />}
    </NavLink>
  );
}
