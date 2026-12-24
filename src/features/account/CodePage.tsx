import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/loading-state';
import { EXAMPLE_ALTITUDES, EXAMPLE_MOUNTAIN } from '@/features/ascent/example';
import { MountainScene } from '@/features/ascent/MountainScene';
import { api } from '@/lib/api/client';
import { redeemCode } from '@/lib/api/auth';
import { useAccount } from '@/lib/api/session';
import type { Offer } from '@/lib/api/types';
import { errorText } from './errorText';
import { FormError } from './fields';
import { offerText } from './offerText';

/**
 * Ο σύνδεσμος με τον κωδικό. Λέει τι δίνει πριν ζητήσει λογαριασμό, και μετά την είσοδο
 * γυρίζει εδώ για να τον χρησιμοποιήσει.
 */
export function CodePage() {
  const { t } = useTranslation();
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const account = useAccount();
  const [offer, setOffer] = useState<Offer>();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.codeOffer(code).then(setOffer, (err: unknown) => setProblem(errorText(t, err)));
  }, [code, t]);

  if (problem && !offer) {
    return (
      <EmptyState
        page
        title={problem}
        action={
          <Button asChild variant="secondary">
            <Link to={account ? '/' : '/login'}>{t(account ? 'nav.today' : 'login.signIn')}</Link>
          </Button>
        }
      />
    );
  }
  if (!offer) return <LoadingState label={t('common.loading')} />;

  const redeem = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await redeemCode(code);
      navigate(offer.kind === 'discount' ? '/plans' : '/', { replace: true });
    } catch (err) {
      setProblem(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <article className="mx-auto max-w-md overflow-hidden rounded-2xl bg-card shadow-elevated">
      <div className="pt-8 [background:var(--sky)]">
        <MountainScene
          mountain={EXAMPLE_MOUNTAIN}
          altitudeM={EXAMPLE_ALTITUDES.at(-1)!}
          altitudes={EXAMPLE_ALTITUDES}
          className="h-52"
        />
      </div>
      <div className="space-y-4 p-6">
        <h1 className="text-balance font-display text-[1.7rem] font-bold leading-tight tracking-tight">
          {offerText(t, offer)}
        </h1>
        <p className="text-[17px] leading-snug text-muted-foreground">
          {t(offer.kind === 'discount' ? 'codes.page.discount' : 'codes.page.free')}
        </p>
        <FormError>{problem}</FormError>
        {account ? (
          <Button size="lg" className="w-full" loading={busy} onClick={() => void redeem()}>
            {t('codes.page.use')}
          </Button>
        ) : (
          <Button asChild size="lg" className="w-full">
            <Link to={`/login?next=${encodeURIComponent(`/code/${code}`)}`}>{t('codes.page.join')}</Link>
          </Button>
        )}
      </div>
    </article>
  );
}
