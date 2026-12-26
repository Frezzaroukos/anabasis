import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, ImagePlus, KeyRound, Pencil, UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast-context';
import { AscentHero } from '@/features/ascent/AscentHero';
import { PictureSheet } from '@/features/ascent/picture/PictureSheet';
import { todayShot } from '@/features/ascent/picture/pictures';
import { Summits } from '@/features/ascent/Summits';
import { useAscent } from '@/features/ascent/useAscent';
import { AddFriendSheet } from '@/features/friends/AddFriendSheet';
import { myStats } from '@/features/friends/friends';
import { Badges, Ladders } from '@/features/friends/PersonView';
import { errorText } from '@/features/account/errorText';
import { api } from '@/lib/api/client';
import { useAccount } from '@/lib/api/session';
import type { Ladder, MyProfile } from '@/lib/api/types';
import { earnedBadges, POINTS, toMeters } from '@/lib/ascent';
import type { Ascent } from '@/lib/db/ascent';
import { localDay } from '@/lib/db/queries';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { EditProfileSheet } from './EditProfileSheet';
import { saveProfile } from './profile';

const ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-[15px] font-medium transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

/** Εγώ: όπως με βλέπουν οι φίλοι μου, και από πού βγήκαν τα μέτρα μου. */
export function ProfilePage() {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const account = useAccount();
  const ascent = useAscent();
  const [profile, setProfile] = useState<MyProfile>();
  const [ladders, setLadders] = useState<Ladder[]>([]);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picturing, setPicturing] = useState(false);

  const load = useCallback(
    () =>
      api.myProfile().then((mine) => {
        setProfile(mine);
        return mine;
      }),
    [],
  );
  useEffect(() => {
    load().catch(() => {
      /* χωρίς σύνδεση φαίνονται όσα ξέρει η συσκευή */
    });
  }, [load]);
  useEffect(() => {
    if (ascent) void myStats().then((stats) => setLadders(stats.ladders));
  }, [ascent]);

  const name = profile?.display_name ?? account?.display_name;
  const username = profile?.username ?? account?.username;
  const picture = profile ? profile.avatar_url : account?.avatar_url;
  const edit = () => {
    if (profile) return setEditing(true);
    load().then(
      () => setEditing(true),
      (err: unknown) => showToast({ message: errorText(t, err) }),
    );
  };

  return (
    <div className="space-y-8">
      <div>
        {profile?.moderation && (
          <Moderation
            reason={profile.moderation.reason}
            at={profile.moderation.at}
            onSeen={() => void saveProfile({ moderation_seen: true }).then(setProfile, () => {})}
          />
        )}
        <AscentHero
          ascent={ascent}
          top={
            <div className="flex items-center gap-3.5 pb-3">
              <button
                type="button"
                onClick={edit}
                aria-label={t('profile.edit')}
                className="shrink-0 rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Avatar name={name ?? username ?? account?.email} url={picture} className="h-16 w-16 text-2xl" />
              </button>
              <div className="min-w-0">
                <h1 className="break-words font-display text-[1.6rem] font-bold leading-tight tracking-tight">
                  {name ?? (username ? `@${username}` : t('profile.noName'))}
                </h1>
                {name && username && <p className="truncate text-sm text-foreground/75">@{username}</p>}
              </div>
            </div>
          }
        >
          <div className="glass flex flex-wrap items-center gap-2.5 rounded-2xl p-4 shadow-elevated md:px-7 md:py-5">
            {profile?.bio && <p className="w-full break-words text-[16px] leading-snug">{profile.bio}</p>}
            <div className="flex w-full gap-2.5">
              <Button className="flex-auto px-3" onClick={edit}>
                <Pencil className="h-4 w-4" aria-hidden />
                {t('common.edit')}
              </Button>
              <Button className="flex-auto px-3" variant="secondary" onClick={() => setAdding(true)}>
                <UserPlus className="h-4.5 w-4.5" aria-hidden />
                {t('friends.add')}
              </Button>
            </div>
            <div className="w-full">
              {ascent && ascent.points > 0 && (
                <button type="button" onClick={() => setPicturing(true)} className={ROW}>
                  <ImagePlus className="h-4.5 w-4.5 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 text-left">{t('picture.make')}</span>
                </button>
              )}
              <Link to="/settings/account" className={ROW}>
                <KeyRound className="h-4.5 w-4.5 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">{t('profile.security')}</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              </Link>
            </div>
          </div>
        </AscentHero>
      </div>

      <section>
        <h2 className="mb-3 font-display text-lg font-bold">{t('ascent.summits')}</h2>
        <Summits altitudeM={ascent?.altitudeM ?? 0} />
      </section>
      <Ladders ladders={ladders} />
      {ascent && <Badges earned={earnedBadges(ascent)} />}
      {ascent && ascent.points > 0 && <Meters ascent={ascent} />}

      {profile && (
        <EditProfileSheet
          open={editing}
          profile={profile}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setProfile(saved);
            setEditing(false);
            showToast({ message: t('profile.saved') });
          }}
        />
      )}
      <AddFriendSheet open={adding} onClose={() => setAdding(false)} />
      {ascent && (
        <PictureSheet
          open={picturing}
          onClose={() => setPicturing(false)}
          shots={{ climb: todayShot(t, ascent, localDay()) }}
          takenAt={new Date()}
        />
      )}
    </div>
  );
}

/** Κανένα μυστήριο: πόσα μέτρα δίνει κάθε πράγμα και πόσα έδωσε ως τώρα. */
function Meters({ ascent }: { ascent: Ascent }) {
  const { t } = useTranslation();
  const rows = [
    { key: 'workouts', count: ascent.completedWorkouts, each: POINTS.workout },
    { key: 'sets', count: ascent.totalSets, each: POINTS.set },
    { key: 'prs', count: ascent.prCount, each: POINTS.pr },
    { key: 'skillSteps', count: ascent.masteredSteps, each: POINTS.skillStep },
  ].filter((r) => r.count > 0);
  return (
    <section>
      <h2 className="font-display text-lg font-bold">{t('ascent.source')}</h2>
      <dl className="mt-2 divide-y divide-border/70">
        {rows.map(({ key, count, each }) => (
          <div key={key} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="min-w-0">
              {t(`ascent.from.${key}`, { count, number: formatNumber(count) })}
              <span className="text-sm text-muted-foreground"> · {formatNumber(each / 10)} m</span>
            </dt>
            <dd className="shrink-0 font-semibold tabular-nums">{formatNumber(toMeters(count * each))} m</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Γιατί αφαιρέθηκε το περιεχόμενο του προφίλ και πώς διαφωνεί κανείς. */
function Moderation({ reason, at, onSeen }: { reason: string; at: string; onSeen: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mb-5 space-y-2 rounded-xl bg-card p-4.5 shadow-elevated text-[15px] leading-snug">
      <p className="font-semibold">{t('profile.moderatedTitle')}</p>
      <p>
        {t('profile.moderatedText', {
          date: formatDay(at.slice(0, 10), 'long'),
          reason: t(`friends.reasons.${reason}`),
        })}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" onClick={onSeen}>
          {t('profile.moderatedSeen')}
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href="mailto:contact@axonos.dev?subject=Anabasis%20profile">{t('profile.moderatedDisagree')}</a>
        </Button>
      </div>
    </div>
  );
}
