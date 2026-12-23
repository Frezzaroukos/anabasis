import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { LoadingState } from '@/components/ui/loading-state';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { codeText, errorText } from '@/features/account/errorText';
import { MountainScene } from '@/features/ascent/MountainScene';
import { api, ApiError } from '@/lib/api/client';
import { useAccount } from '@/lib/api/session';
import type { InvitePreview } from '@/lib/api/types';
import { standing } from '@/lib/ascent';
import { formatNumber } from '@/lib/number';
import { act, nameOf } from './friends';

/**
 * Ο σύνδεσμος που έστειλε ένας φίλος. Ανοίγει και χωρίς λογαριασμό: δείχνει ποιος
 * καλεί, και μετά την εγγραφή γυρίζει εδώ για να γίνετε φίλοι.
 */
export function InvitePage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const account = useAccount();
  const [host, setHost] = useState<InvitePreview>();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.invitePreview(token).then(setHost, (err: unknown) =>
      setProblem(
        err instanceof ApiError && err.status === 404 ? t('friends.inviteGone') : errorText(t, err),
      ),
    );
  }, [token, t]);

  if (problem && !host) {
    return (
      <EmptyState
        title={problem}
        action={
          <Button asChild variant="secondary">
            <Link to={account ? '/friends' : '/login'}>
              {t(account ? 'nav.friends' : 'auth.signIn')}
            </Link>
          </Button>
        }
      />
    );
  }
  if (!host) return <LoadingState label={t('common.loading')} />;

  const name = nameOf(host, t('friends.someone'));
  const { mountain } = standing(host.altitude_m);
  const accept = async () => {
    setBusy(true);
    const error = await act(() => api.acceptInvite(token));
    setBusy(false);
    // Δικός του σύνδεσμος ή ήδη φίλοι: και τα δύο τα δείχνει η σελίδα των φίλων.
    if (!error || error === 'already_friends') navigate('/friends', { replace: true });
    else setProblem(error === 'not_found' ? t('friends.inviteOwn') : codeText(t, error));
  };

  return (
    <article className="mx-auto max-w-md overflow-hidden rounded-2xl bg-card shadow-elevated">
      <div className="[background:var(--sky)]">
        <div className="flex flex-col items-center px-6 pt-8 text-center">
          <Avatar name={host.display_name ?? host.username} url={host.avatar_url} className="h-20 w-20 text-3xl" />
          <h1 className="mt-4 text-balance font-display text-[1.7rem] font-bold leading-tight tracking-tight">
            {name}
            <span className="block text-[17px] font-medium tracking-normal">{t('friends.invitedLine')}</span>
          </h1>
        </div>
        <MountainScene mountain={mountain} altitudeM={host.altitude_m} className="mt-2 h-56" />
      </div>
      <div className="space-y-4 p-6">
        <p className="text-[17px] leading-snug">
          {t('friends.invitedText', {
            name,
            meters: formatNumber(host.altitude_m),
            mountain: t(`ascent.mountain.${mountain.key}`),
          })}
        </p>
        {account ? (
          <Button size="lg" className="w-full" loading={busy} onClick={() => void accept()}>
            {t('friends.climbTogether')}
          </Button>
        ) : (
          <Button asChild size="lg" className="w-full">
            <Link to={`/login?next=${encodeURIComponent(`/i/${token}`)}`}>{t('friends.joinAndClimb')}</Link>
          </Button>
        )}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </div>
    </article>
  );
}
