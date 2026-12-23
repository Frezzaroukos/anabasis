import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Avatar } from '@/components/Avatar';
import { MountainScene } from '@/features/ascent/MountainScene';
import { BADGE_VISUALS, FALLBACK_BADGE_VISUAL } from '@/features/profile/badgeIcons';
import { BADGES, standing } from '@/lib/ascent';
import type { Ladder, Person } from '@/lib/api/types';
import { db } from '@/lib/db';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { nameOf } from './friends';

/** Το προφίλ κάποιου: πού βρίσκεται στο βουνό, σε ποια σκαλιά, τι έχει κερδίσει. */
export function PersonView({
  person,
  action,
  className,
}: {
  person: Person;
  /** Πάνω δεξιά, δίπλα στο όνομα. */
  action?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const { mountain } = standing(person.altitude_m);
  const name = nameOf(person, t('friends.someone'));
  return (
    <div className={cn('space-y-6', className)}>
      <div className="relative overflow-hidden rounded-2xl [background:var(--sky)]">
        <div className="flex items-center gap-3.5 px-5 pt-5">
          <Avatar name={person.display_name ?? person.username} url={person.avatar_url} className="h-16 w-16 text-2xl" />
          <div className="min-w-0 flex-1">
            <h1 className="break-words font-display text-2xl font-bold leading-tight tracking-tight">{name}</h1>
            {person.display_name && person.username && (
              <p className="truncate text-sm text-foreground/75">@{person.username}</p>
            )}
          </div>
          {action && <div className="-mr-2 self-start">{action}</div>}
        </div>
        <div className="px-5 pt-4">
          <p className="font-display text-[2.6rem] font-bold leading-none tracking-tight">
            {formatNumber(person.altitude_m)} m
          </p>
          <p className="mt-1 text-[15px] text-foreground/85">{t(`ascent.mountain.${mountain.key}`)}</p>
        </div>
        <MountainScene mountain={mountain} altitudeM={person.altitude_m} className="-mt-8 h-52" />
      </div>
      {person.bio && <p className="break-words text-[17px] leading-snug">{person.bio}</p>}
      <dl className="grid grid-cols-3 gap-2.5">
        <Fact label={t('friends.week')} value={`+${formatNumber(person.week_m)} m`} />
        <Fact label={t('friends.streak')} value={t('friends.days', { count: person.streak_days })} />
        <Fact
          label={t('friends.longest')}
          value={t('friends.days', { count: person.longest_streak_days })}
        />
      </dl>
      <Ladders ladders={person.ladders} />
      <Badges earned={person.badges} />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-card px-3 py-3">
      <dt className="text-[13px] leading-tight text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-display text-lg font-bold leading-tight">{value}</dd>
    </div>
  );
}

const skillId = (n: number) => `sk-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Κάθε σκάλα ως σκαλοπάτια: γεμάτα όσα ανέβηκε. */
export function Ladders({ ladders }: { ladders: readonly Ladder[] }) {
  const { t } = useTranslation();
  const names = useLiveQuery(async () => {
    const skills = await db.skills.bulkGet(ladders.map((l) => skillId(l.skill)));
    return new Map(skills.flatMap((s, i) => (s ? [[ladders[i]!.skill, s.name] as const] : [])));
  }, [ladders]);
  if (ladders.length === 0) return null;
  return (
    <section>
      <h2 className="font-display text-lg font-bold">{t('friends.ladders')}</h2>
      <ul className="mt-2 divide-y divide-border/70">
        {[...ladders]
          .sort((a, b) => b.done / b.total - a.done / a.total)
          .map((l) => (
            <li key={l.skill} className="flex items-center justify-between gap-4 py-3">
              <span className="min-w-0 truncate font-medium">{names?.get(l.skill) ?? ''}</span>
              <MiniStairs done={l.done} total={l.total} />
            </li>
          ))}
      </ul>
    </section>
  );
}

export function MiniStairs({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation();
  const stairs = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => `V${26 - (from + i + 1) * (22 / total)}h${84 / total}`).join('');
  const x = (done * 84) / total;
  const y = 26 - done * (22 / total);
  return (
    <span className="flex shrink-0 items-center gap-3">
      <svg aria-hidden viewBox="0 0 88 28" className="h-7 w-22" fill="none" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
        <path d={`M${2 + x} ${y}${stairs(done, total)}`} stroke="hsl(var(--border))" />
        <path d={`M2 26${stairs(0, done)}`} stroke={done === total ? 'hsl(var(--gold))' : 'hsl(var(--primary-text))'} />
      </svg>
      <span className="w-8 text-right text-sm font-semibold text-muted-foreground">
        <span className="sr-only">{t('dashboard.ladderProgress', { done, total })}</span>
        <span aria-hidden>
          {done}/{total}
        </span>
      </span>
    </span>
  );
}

export function Badges({ earned }: { earned: readonly string[] }) {
  const { t } = useTranslation();
  const badges = BADGES.filter((b) => earned.includes(b.id));
  if (badges.length === 0) return null;
  return (
    <section>
      <h2 className="font-display text-lg font-bold">{t('gami.badges')}</h2>
      <ul className="mt-3 grid gap-3.5 sm:grid-cols-2">
        {badges.map((b) => {
          const { Icon, tone } = BADGE_VISUALS[b.id] ?? FALLBACK_BADGE_VISUAL;
          return (
            <li key={b.id} className="flex items-center gap-3">
              <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-full', tone)}>
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold leading-tight">{t(b.nameKey)}</span>
                <span className="block text-sm leading-snug text-muted-foreground">{t(b.descKey)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
