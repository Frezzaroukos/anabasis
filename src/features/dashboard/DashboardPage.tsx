import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Avatar } from '@/components/Avatar';
import { AscentHero } from '@/features/ascent/AscentHero';
import { useAscent } from '@/features/ascent/useAscent';
import { WeekStairs } from '@/features/ascent/WeekStairs';
import { TrialNotice } from '@/features/account/TrialNotice';
import { DeloadCard } from '@/features/coach/DeloadCard';
import { NextMovesCard } from '@/features/coach/NextMovesCard';
import { FriendsCard } from '@/features/friends/FriendsCard';
import { useAppSettings } from '@/hooks/useAppSettings';
import { useAccount } from '@/lib/api/session';
import { getCurrentProfile, localDay } from '@/lib/db/queries';
import { DEFAULT_USER_ID } from '@/lib/db/session';
import { cn } from '@/lib/utils';
import { FULL_WIDTH, resolveCardOrder, type DashboardCardKey } from './cards';
import { BodySummaryCard } from './components/BodySummaryCard';
import { ConsistencyHeatmap } from './components/ConsistencyHeatmap';
import { ConsistencyStrip } from './components/ConsistencyStrip';
import { GoalsCard } from './components/GoalsCard';
import { InsightsCard } from './components/InsightsCard';
import { RecentActivityCard } from './components/RecentActivityCard';
import { RecentPRsCard } from './components/RecentPRsCard';
import { ScheduledTodayCard } from './components/ScheduledTodayCard';
import { SkillLadderCard } from './components/SkillLadderCard';
import { SkillsProgressCard } from './components/SkillsProgressCard';
import { TodayCard } from './components/TodayCard';
import { WeeklyVolumeCard } from './components/WeeklyVolumeCard';

/** Την πρώτη προγραμματισμένη την ξεκινά ήδη η κάρτα της ημέρας· εδώ μένουν οι υπόλοιπες. */
const ScheduledOnHome = () => <ScheduledTodayCard hideSingle />;

const CARD_COMPONENTS: Record<DashboardCardKey, React.ComponentType> = {
  skillLadder: SkillLadderCard,
  scheduled: ScheduledOnHome,
  goals: GoalsCard,
  community: FriendsCard,
  prs: RecentPRsCard,
  recentActivity: RecentActivityCard,
  insights: InsightsCard,
  heatmap: ConsistencyHeatmap,
  consistency: ConsistencyStrip,
  volume: WeeklyVolumeCard,
  skills: SkillsProgressCard,
  body: BodySummaryCard,
};

function greetingKey(hour: number): string {
  if (hour >= 5 && hour < 12) return 'today.morning';
  return hour >= 12 && hour < 18 ? 'today.afternoon' : 'today.evening';
}

/**
 * Σήμερα: πόσο ψηλά είσαι, τι έχει η μέρα, πώς πάει η εβδομάδα. Από κάτω όσες κάρτες
 * διάλεξε ο χρήστης· μια κρυμμένη δεν κάνει κανένα ερώτημα στη βάση, και μια κάρτα
 * χωρίς δεδομένα δεν εμφανίζεται.
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const account = useAccount();
  const ascent = useAscent();
  const profile = useLiveQuery(() => getCurrentProfile(), []);
  // Το προεπιλεγμένο προφίλ έχει γενικό όνομα: χαιρετάμε μόνο όποιον το όρισε.
  const name = profile && profile.id !== DEFAULT_USER_ID ? profile.display_name : null;
  const greeting = t(greetingKey(new Date().getHours()));
  const todayPoints = ascent?.days.find((d) => d.day === localDay())?.points ?? 0;

  return (
    <div className="space-y-4 md:space-y-6">
      <AscentHero
        ascent={ascent}
        top={
          <h1 className="truncate text-[17px] font-semibold leading-10">
            {name ? `${greeting}, ${name}` : greeting}
          </h1>
        }
        aside={
          <Link
            to="/me"
            aria-label={t('nav.profile')}
            className="shrink-0 rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:hidden"
          >
            <Avatar name={name ?? account?.email} url={account?.avatar_url} className="h-10 w-10" />
          </Link>
        }
      >
        <div className="glass rounded-2xl p-4.5 shadow-elevated md:grid md:grid-cols-2 md:items-center md:gap-10 md:px-7 md:py-6">
          <TodayCard todayPoints={todayPoints} />
          <div className="mt-4 border-t border-foreground/8 pt-3 md:mt-0 md:border-0 md:pt-0">
            <WeekStairs days={ascent?.days} />
          </div>
        </div>
      </AscentHero>

      <TrialNotice />
      <NextMovesCard />
      <DeloadCard />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
        {resolveCardOrder(settings?.dashboard_cards)
          .filter((card) => card.visible)
          .map(({ key }) => {
            const Card = CARD_COMPONENTS[key];
            return (
              <div
                key={key}
                className={cn('empty:hidden *:h-full', FULL_WIDTH.includes(key) && 'md:col-span-2')}
              >
                <Card />
              </div>
            );
          })}
      </div>
    </div>
  );
}
