import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/loading-state';
import { errorText } from '@/features/account/errorText';
import { api, ApiError } from '@/lib/api/client';
import { hasAccess, useAccount } from '@/lib/api/session';
import type { KnownPerson, Person } from '@/lib/api/types';
import { FriendButton, PersonMenu } from './PersonActions';
import { PersonView } from './PersonView';

/** /u/<username>: ό,τι έχει διαλέξει να δείχνει ο καθένας. */
export function PersonPage() {
  const { t } = useTranslation();
  const { username = '' } = useParams();
  const account = useAccount();
  const signedIn = account != null && hasAccess(account);
  const [person, setPerson] = useState<Person>();
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => {
    setProblem(null);
    (signedIn ? api.person(username) : api.publicPerson(username)).then(setPerson, (err: unknown) => {
      setPerson(undefined);
      setProblem(
        err instanceof ApiError && err.status === 404 ? t('friends.privateProfile') : errorText(t, err),
      );
    });
  }, [signedIn, username, t]);
  useEffect(load, [load]);

  if (problem) {
    return (
      <EmptyState
        page
        title={problem}
        action={
          <Button variant="secondary" onClick={load}>
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  if (!person) return <LoadingState label={t('common.loading')} />;

  const known = person.account_id ? (person as KnownPerson) : null;
  return (
    <div className="mx-auto max-w-xl">
      <PersonView
        person={person}
        action={
          known && person.friendship !== 'self' && <PersonMenu person={known} onGone={load} />
        }
      />
      <div className="mt-6 flex items-center justify-between gap-3">
        {person.friendship === 'self' ? (
          <Button asChild variant="secondary">
            <Link to="/me">{t('profile.edit')}</Link>
          </Button>
        ) : known ? (
          <FriendButton person={known} onChange={load} />
        ) : (
          <Button asChild size="lg" className="w-full">
            <Link to={`/login?next=${encodeURIComponent(`/u/${username}`)}`}>{t('friends.joinAndClimb')}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
