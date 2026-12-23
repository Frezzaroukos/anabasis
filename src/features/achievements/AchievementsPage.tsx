import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, LineChart, Lock, Sparkles, Users } from 'lucide-react';
import { getGamificationInput } from '@/lib/db/queries';
import { useCountUp } from '@/hooks/useCountUp';
import { Logo } from '@/components/Logo';
import { cn } from '@/lib/utils';
import {
  levelProgress,
  badgeStates,
  xpBreakdown,
  hasActivity,
  totalXp,
  type GamificationInput,
} from '@/lib/gamification';
import { BADGE_VISUALS, FALLBACK_BADGE_VISUAL } from './badgeIcons';
import { formatNumber } from '@/lib/number';

const RING_R = 52;
const RING_CIRC = 2 * Math.PI * RING_R;

/**
 * «Η ανάβασή σου» — XP, στάδιο (υψόμετρο), badges κορυφών. Καμία ψεύτικη
 * πρόοδος: σε φρέσκο προφίλ δείχνει προτροπή, όχι επίπεδο-1 spam.
 */
export function AchievementsPage() {
  const { t } = useTranslation();
  const data = useLiveQuery(() => getGamificationInput(), [], null);

  if (data === null) {
    // Skeleton αντί για κενή οθόνη όσο φορτώνει (public-facing surface).
    return (
      <div className="space-y-6">
        <Header t={t} />
        <div className="h-56 animate-pulse rounded-xl bg-card" />
        <CommunityLink />
      </div>
    );
  }

  if (!hasActivity(data)) {
    return (
      <div className="space-y-6">
        <Header t={t} />
        <section className="rounded-xl bg-card p-8 text-center">
          <Logo className="mx-auto h-12 w-12 text-muted-foreground" />
          <p className="mt-4 text-sm text-muted-foreground">{t('gami.emptyHint')}</p>
        </section>
        <RelatedLinks />
        <CommunityLink />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Header t={t} />
      <XpHero data={data} />
      <Badges data={data} />
      <Breakdown data={data} />
      <RelatedLinks />
      <CommunityLink />
    </div>
  );
}

function Header({ t }: { t: ReturnType<typeof useTranslation>['t'] }) {
  return (
    <header>
      <h1 className="font-display text-2xl font-semibold tracking-tight">{t('gami.title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('gami.subtitle')}</p>
    </header>
  );
}

function CommunityLink() {
  const { t } = useTranslation();
  return (
    <Link
      to="/community"
      className="group flex items-center justify-between gap-4 rounded-xl bg-card p-4 transition-colors hover:bg-card/80"
    >
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-gold/10 text-gold-strong">
          <Users className="h-5 w-5" />
        </span>
        <div>
          <p className="text-sm font-medium">{t('community.title')}</p>
          <p className="text-xs text-muted-foreground">{t('community.short')}</p>
        </div>
      </div>
      <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

function XpHero({ data }: { data: GamificationInput }) {
  const { t } = useTranslation();
  const prog = levelProgress(totalXp(data));
  const animatedXp = useCountUp(prog.xp);
  const offset = RING_CIRC * (1 - prog.fraction);

  return (
    <section className="flex flex-col items-center rounded-xl bg-card p-6">
      <div className="relative h-40 w-40">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle cx="60" cy="60" r={RING_R} fill="none" stroke="hsl(var(--muted))" strokeWidth="8" />
          <circle
            cx="60"
            cy="60"
            r={RING_R}
            fill="none"
            stroke="hsl(var(--primary))"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={RING_CIRC}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.22,1,0.36,1)' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-4xl font-semibold leading-none tabular-nums">
            {prog.level}
          </span>
          <span className="mt-1 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            {t('gami.level')}
          </span>
        </div>
      </div>
      <p className="mt-4 font-display text-lg font-semibold">{t(prog.tier.nameKey)}</p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {prog.tier.altitudeM > 0 ? `${formatNumber(prog.tier.altitudeM)} m · ` : ''}
        {formatNumber(animatedXp)} XP
      </p>
      <p className="mt-2 text-xs text-muted-foreground tabular-nums">
        {t('gami.toNext', { xp: formatNumber(prog.xpForNextLevel - prog.xp) })}
      </p>
    </section>
  );
}

function Badges({ data }: { data: GamificationInput }) {
  const { t } = useTranslation();
  const badges = badgeStates(data);
  return (
    <section>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t('gami.badges')}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {badges.map((b) => {
          const visual = BADGE_VISUALS[b.id] ?? FALLBACK_BADGE_VISUAL;
          const Icon = visual.Icon;
          return (
            <div
              key={b.id}
              className={cn(
                'flex flex-col items-center rounded-xl p-4 text-center',
                b.isEarned ? 'bg-card' : 'border border-dashed border-border',
              )}
            >
              {b.isEarned ? (
                <span className={cn('grid h-10 w-10 place-items-center rounded-full', visual.tone)}>
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-elevated text-muted-foreground">
                  <Lock className="h-4 w-4" aria-hidden />
                </span>
              )}
              <span
                className={cn('mt-2 text-sm font-medium', !b.isEarned && 'text-muted-foreground')}
              >
                {t(b.nameKey)}
              </span>
              <span className="mt-0.5 text-xs leading-tight text-muted-foreground">
                {t(b.descKey)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Breakdown({ data }: { data: GamificationInput }) {
  const { t } = useTranslation();
  const rows = xpBreakdown(data);
  if (rows.length === 0) return null;
  return (
    <section className="rounded-xl bg-card p-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t('gami.breakdown')}
      </p>
      <ul className="divide-y divide-border/60">
        {rows.map((r) => (
          <li key={r.labelKey} className="flex items-center justify-between py-2 text-sm">
            <span className="text-muted-foreground">
              {t(r.labelKey)} <span className="tabular-nums">×{r.count}</span>
            </span>
            <span className="font-mono tabular-nums">+{formatNumber(r.xp)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}


function RelatedLinks() {
  const { t } = useTranslation();
  const links = [
    { to: '/skills', Icon: Sparkles, title: t('skills.title'), hint: t('gami.relatedSkills') },
    { to: '/progress', Icon: LineChart, title: t('progress.title'), hint: t('gami.relatedProgress') },
  ];
  return (
    <section className="grid gap-2 sm:grid-cols-2">
      {links.map(({ to, Icon, title, hint }) => (
        <Link
          key={to}
          to={to}
          className="group flex items-center gap-3 rounded-xl bg-card p-4 transition-colors hover:bg-card/80"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{title}</span>
            <span className="block text-xs text-muted-foreground">{hint}</span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ))}
    </section>
  );
}
