import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { BottomSheet } from '@/components/ui/sheet';
import { useAscent } from '@/features/ascent/useAscent';
import { useAccount } from '@/lib/api/session';
import { api } from '@/lib/api/client';
import type { BlockedPerson, KnownPerson } from '@/lib/api/types';
import { toMeters } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { cn } from '@/lib/utils';
import { AddFriendSheet } from './AddFriendSheet';
import { nameOf, useFriends } from './friends';
import { FriendsMountain, type Climber } from './FriendsMountain';
import { FriendButton, PersonMenu } from './PersonActions';
import { PersonView } from './PersonView';

type Period = 'all' | 'week';

export function FriendsPage() {
  const { t } = useTranslation();
  const people = useFriends();
  const [adding, setAdding] = useState(false);
  const waiting = people?.filter((p) => p.friendship === 'in') ?? [];
  const asked = people?.filter((p) => p.friendship === 'out') ?? [];
  const friends = people?.filter((p) => p.friendship === 'friend') ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.friends')}
        description={t('friends.intro')}
        action={
          <Button onClick={() => setAdding(true)}>
            <UserPlus className="h-4.5 w-4.5" aria-hidden />
            {t('friends.add')}
          </Button>
        }
      />
      {waiting.length > 0 && (
        <Requests title={t('friends.waitingTitle')} people={waiting} />
      )}
      {people && (friends.length > 0 ? <Party friends={friends} /> : <Alone onAdd={() => setAdding(true)} />)}
      {asked.length > 0 && <Requests title={t('friends.askedTitle')} people={asked} />}
      <Blocked />
      <AddFriendSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

/** Εγώ και οι φίλοι μου στο ίδιο βουνό, και από κάτω με σειρά. */
function Party({ friends }: { friends: readonly KnownPerson[] }) {
  const { t } = useTranslation();
  const account = useAccount();
  const ascent = useAscent();
  const [period, setPeriod] = useState<Period>('all');
  const [open, setOpen] = useState<KnownPerson | null>(null);

  const rows: (Climber & { week_m: number; person: KnownPerson | null })[] = friends.map((p) => ({
    id: p.account_id,
    name: nameOf(p, t('friends.someone')),
    own: p.display_name ?? p.username,
    avatar_url: p.avatar_url,
    altitude_m: p.altitude_m,
    week_m: p.week_m,
    isMe: false,
    person: p,
  }));
  if (account && ascent) {
    rows.push({
      id: account.id,
      name: account.display_name ?? t('friends.me'),
      own: account.display_name ?? account.username ?? account.email,
      avatar_url: account.avatar_url ?? null,
      altitude_m: ascent.altitudeM,
      week_m: toMeters(ascent.weekPoints),
      isMe: true,
      person: null,
    });
  }
  const meters = (r: (typeof rows)[number]) => (period === 'week' ? r.week_m : r.altitude_m);
  const ranked = [...rows].sort((a, b) => meters(b) - meters(a));

  return (
    <section className="space-y-4">
      <div className="overflow-hidden rounded-2xl [background:var(--sky)]">
        <FriendsMountain climbers={rows} />
      </div>
      <Segmented
        label={t('friends.rankBy')}
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'all', label: t('friends.total') },
          { value: 'week', label: t('friends.thisWeek') },
        ]}
      />
      <ol className="divide-y divide-border/70 rounded-xl bg-card px-4">
        {ranked.map((r) => {
          const line = (
            <>
              <Avatar name={r.own} url={r.avatar_url} className="h-11 w-11" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {r.name}
                  {r.isMe && account?.display_name && (
                    <span className="font-normal text-muted-foreground"> {t('friends.you')}</span>
                  )}
                </span>
                <span className="block truncate text-sm text-muted-foreground">
                  {period === 'week'
                    ? `${formatNumber(r.altitude_m)} m`
                    : t('friends.gained', { meters: formatNumber(r.week_m) })}
                </span>
              </span>
              <span className="shrink-0 font-display text-lg font-bold tabular-nums">
                {period === 'week' ? '+' : ''}
                {formatNumber(meters(r))} m
              </span>
            </>
          );
          return (
            <li key={r.id} className={cn('flex items-center', r.isMe && '-mx-4 bg-primary/6 px-4')}>
              {r.person ? (
                <button
                  type="button"
                  onClick={() => setOpen(r.person)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {line}
                </button>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-3 py-3">{line}</span>
              )}
            </li>
          );
        })}
      </ol>
      <BottomSheet open={open !== null} onClose={() => setOpen(null)}>
        {open && (
          <div className="px-4 pb-6">
            <PersonView
              person={open}
              action={<PersonMenu person={open} onGone={() => setOpen(null)} />}
            />
          </div>
        )}
      </BottomSheet>
    </section>
  );
}

function Alone({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation();
  const account = useAccount();
  const ascent = useAscent();
  return (
    <section className="overflow-hidden rounded-2xl bg-card">
      <div className="[background:var(--sky)]">
        <FriendsMountain
          climbers={[
            {
              id: 'me',
              name: account?.display_name ?? account?.email ?? '',
              own: account?.display_name ?? account?.username ?? account?.email ?? null,
              avatar_url: account?.avatar_url ?? null,
              altitude_m: ascent?.altitudeM ?? 0,
              isMe: true,
            },
          ]}
        />
      </div>
      <div className="space-y-4 p-5">
        <div>
          <h2 className="font-display text-xl font-bold leading-tight">{t('friends.aloneTitle')}</h2>
          <p className="mt-1 text-[15px] text-muted-foreground">{t('friends.aloneText')}</p>
        </div>
        <Button size="lg" onClick={onAdd}>
          <UserPlus className="h-5 w-5" aria-hidden />
          {t('friends.inviteFirst')}
        </Button>
      </div>
    </section>
  );
}

function Requests({ title, people }: { title: string; people: readonly KnownPerson[] }) {
  const { t } = useTranslation();
  return (
    <section>
      <h2 className="font-display text-lg font-bold">{title}</h2>
      <ul className="mt-2 divide-y divide-border/70 rounded-xl bg-card px-4">
        {people.map((p) => (
          <li key={p.account_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <Avatar name={p.display_name ?? p.username} url={p.avatar_url} className="h-11 w-11" />
            <span className="min-w-0 flex-1 basis-28">
              <span className="block truncate font-semibold">{nameOf(p, t('friends.someone'))}</span>
              <span className="block truncate text-sm text-muted-foreground">
                {p.friendship === 'out' ? t('friends.noAnswer') : `${formatNumber(p.altitude_m)} m`}
              </span>
            </span>
            <FriendButton person={p} />
            <PersonMenu person={p} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Φαίνεται μόνο αν έχει αποκλείσει κάποιον. */
function Blocked() {
  const { t } = useTranslation();
  const [people, setPeople] = useState<BlockedPerson[]>([]);
  const count = useFriends()?.length;
  useEffect(() => {
    api.blockedPeople().then(setPeople, () => {});
  }, [count]);
  if (people.length === 0) return null;
  return (
    <details className="rounded-xl bg-card px-4">
      <summary className="flex min-h-12 cursor-pointer items-center text-[15px] font-medium text-muted-foreground">
        {t('friends.blockedCount', { count: people.length })}
      </summary>
      <ul className="divide-y divide-border/70">
        {people.map((p) => (
          <li key={p.account_id} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 truncate">{nameOf(p, t('friends.someone'))}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void api.unblock(p.account_id).then(
                  () => setPeople((all) => all.filter((b) => b !== p)),
                  () => {},
                )
              }
            >
              {t('friends.unblock')}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
