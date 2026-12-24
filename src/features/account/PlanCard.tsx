import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api/client';
import type { Account } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Card, SectionTitle } from '@/components/ui/Section';
import { errorText } from './errorText';
import { FormError } from './fields';
import { GiftCode } from './GiftCode';
import { usePaymentState } from './paymentWatch';

/** Τι ισχύει τώρα και τι θα γίνει στη λήξη. */
function planLine(account: Account): { key: string; date: string | null } {
  const { access, subscription } = account;
  const until = access?.until ?? null;
  if (!access || access.level === 'open') return { key: 'open', date: null };
  if (access.level === 'pro' && subscription) {
    if (subscription.status === 'past_due') return { key: 'pastDue', date: until };
    return { key: subscription.cancel_at_period_end ? 'ends' : 'renews', date: until };
  }
  if (access.level === 'pro') return { key: 'ends', date: until };
  if (access.level === 'lifetime' && account.plan_source === 'admin') return { key: 'gift', date: null };
  return { key: access.level, date: until };
}

export function PlanCard({ account }: { account: Account }) {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const billing = params.get('billing');
  const payment = usePaymentState(billing === 'success');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { key, date } = planLine(account);
  const level = account.access?.level;
  const canBuy = level === 'trial' || level === 'expired' || level === 'pro';

  const manage = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign((await api.billingPortal()).url);
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionTitle>{t('account.plan')}</SectionTitle>
      <p className="font-semibold">
        {account.subscription && level === 'pro'
          ? t(`plans.${account.subscription.plan}.name`)
          : t(`account.level.${key}.title`)}
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {t(`account.level.${key}.note`, {
          date:
            date &&
            new Date(date).toLocaleDateString(i18n.resolvedLanguage, {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            }),
        })}
      </p>

      {payment !== 'none' && (
        <p className="mt-3 rounded-md bg-primary/10 px-3 py-2 text-sm" role="status">
          {t(`account.payment.${payment}`)}
        </p>
      )}
      {billing === 'cancel' && payment === 'none' && (
        <p className="mt-3 rounded-md bg-elevated px-3 py-2 text-sm" role="status">
          {t('account.payment.cancelled')}
        </p>
      )}
      <FormError>{error}</FormError>

      <div className="mt-4 flex flex-wrap gap-2">
        {(canBuy || level === 'open') && (
          <Button asChild variant={level === 'pro' || level === 'open' ? 'secondary' : 'default'}>
            <Link to="/plans">{t(level === 'pro' ? 'account.goLifetime' : 'account.seePlans')}</Link>
          </Button>
        )}
        {account.has_billing && (
          <Button variant="secondary" loading={busy} onClick={() => void manage()}>
            {t('account.manageBilling')}
          </Button>
        )}
      </div>
      {account.has_billing && (
        <Link
          to="/withdraw"
          className="mt-3 inline-flex items-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground tap:min-h-11"
        >
          {t('withdraw.link')}
        </Link>
      )}
      {(canBuy || level === 'open') && (
        <div className="mt-2">
          <GiftCode />
        </div>
      )}
    </Card>
  );
}
