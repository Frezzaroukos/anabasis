import { lazy, Suspense, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Play, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';
import { useAccount } from '@/lib/api/session';
import { cn } from '@/lib/utils';
import { hubOf, HUBS, type Hub } from './navItems';

const LogSheet = lazy(() =>
  import('@/features/workout/components/LogSheet').then((m) => ({ default: m.LogSheet })),
);

const round =
  'mx-auto flex h-14 w-14 items-center justify-center rounded-full transition active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/** Η μπάρα του κινητού: τέσσερις χώροι και στη μέση ό,τι γράφεις. */
export function TabBar() {
  const { pathname } = useLocation();
  const current = hubOf(pathname);
  const [today, calendar, progress, me] = HUBS as [Hub, Hub, Hub, Hub];
  return (
    <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
      {/* Δύο ίσα μισά γύρω από το «+»: κάθε λέξη παίρνει όσο χρειάζεται και εκείνο μένει
          στη μέση, ως τα 320 px. */}
      <div className="glass pointer-events-auto mx-auto grid h-19 max-w-md grid-cols-[1fr_4rem_1fr] items-center rounded-full px-1.5 shadow-elevated-lg">
        <ul className="flex">
          <Tab hub={today} active={current === today} />
          <Tab hub={calendar} active={current === calendar} />
        </ul>
        <LogButton className={round} />
        <ul className="flex">
          <Tab hub={progress} active={current === progress} />
          <Tab hub={me} active={current === me} />
        </ul>
      </div>
    </nav>
  );
}

function Tab({ hub: { to, labelKey, Icon }, active }: { hub: Hub; active: boolean }) {
  const { t } = useTranslation();
  const requests = useAccount()?.friend_requests ?? 0;
  const waiting = to === '/me' && requests > 0;
  return (
    <li className="min-w-0 flex-auto">
      <Link
        to={to}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex h-16 flex-col items-center justify-center gap-1 rounded-full text-[11.5px] font-semibold tracking-[-0.01em] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
          active ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <Icon className="h-6 w-6" />
        <span className="max-w-full truncate">{t(labelKey)}</span>
        {waiting && (
          <span
            role="img"
            aria-label={t('friends.waiting', { count: requests })}
            className="absolute right-[calc(50%-1.1rem)] top-2.5 h-2.5 w-2.5 rounded-full bg-gold"
          />
        )}
      </Link>
    </li>
  );
}

/** «+» για νέα καταγραφή, ή επιστροφή σε αυτήν που τρέχει. */
export function LogButton({ className, withLabel = false }: { className: string; withLabel?: boolean }) {
  const { t } = useTranslation();
  const active = useActiveWorkout();
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);

  if (active) {
    return (
      <Link
        to="/workout/active"
        aria-label={withLabel ? undefined : t('dashboard.continueCta')}
        className={cn(className, 'bg-primary text-primary-foreground')}
      >
        <Play className="h-5 w-5 fill-current" aria-hidden />
        {withLabel && t('dashboard.continueCta')}
      </Link>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={withLabel ? undefined : t('log.open')}
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className={cn(className, 'bg-foreground text-background')}
      >
        <Plus className="h-6 w-6" strokeWidth={2.5} aria-hidden />
        {withLabel && t('log.open')}
      </button>
      {used && (
        <Suspense fallback={null}>
          <LogSheet open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
