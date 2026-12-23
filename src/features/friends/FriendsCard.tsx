import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Card, SectionTitle } from '@/components/ui/Section';
import { formatNumber } from '@/lib/number';
import { nameOf, useFriends } from './friends';

/** Στην αρχική: οι φίλοι που ανέβηκαν αυτή την εβδομάδα. */
export function FriendsCard() {
  const { t } = useTranslation();
  const people = useFriends();
  if (!people) return null;
  const friends = people.filter((p) => p.friendship === 'friend');
  const waiting = people.filter((p) => p.friendship === 'in').length;
  const climbing = friends.filter((p) => p.week_m > 0).sort((a, b) => b.week_m - a.week_m);

  return (
    <Card>
      <SectionTitle
        action={
          <Link to="/friends" className="flex items-center text-sm font-medium text-primary hover:underline">
            {t('dashboard.viewAll')}
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        }
      >
        {t('friends.cardTitle')}
      </SectionTitle>
      {waiting > 0 && (
        <Link to="/friends" className="mb-3 block rounded-md bg-gold/12 px-3 py-2.5 text-sm font-medium">
          {t('friends.waiting', { count: waiting })}
        </Link>
      )}
      {climbing.length > 0 ? (
        <ul className="space-y-3">
          {climbing.slice(0, 4).map((p) => (
            <li key={p.account_id} className="flex items-center gap-3">
              <Avatar name={p.display_name ?? p.username} url={p.avatar_url} className="h-9 w-9 text-sm" />
              <span className="min-w-0 flex-1 truncate font-medium">{nameOf(p, t('friends.someone'))}</span>
              <span className="shrink-0 text-[15px] font-semibold tabular-nums">+{formatNumber(p.week_m)} m</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-muted-foreground">
          {t(friends.length > 0 ? 'friends.cardQuiet' : 'friends.cardEmpty')}
        </p>
      )}
    </Card>
  );
}
