import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { api } from '@/lib/api/client';
import type { Account, BillingPlan, BillingPlanId } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { errorText } from './errorText';
import { FormError } from './fields';
import { startPaymentWatch } from './paymentWatch';
import { useBillingConfig } from './useBillingConfig';
import { formatPrice } from '@/lib/money';

/** Κάτω από τόσες θέσεις, το «απομένουν Ν» βοηθά κάποιον να αποφασίσει. */
const FEW_LEFT = 50;

/**
 * Τα πλάνα που έχουν νόημα για αυτόν τον λογαριασμό. Το «founding» και το
 * κανονικό εφάπαξ είναι το ίδιο προϊόν: όσο υπάρχουν θέσεις, δείχνουμε μόνο το
 * φθηνό και γράφουμε δίπλα πόσο θα κοστίζει μετά.
 */
function offeredPlans(plans: BillingPlan[], account: Account): BillingPlan[] {
  const available = plans.filter((p) => p.available);
  const founding = available.some((p) => p.id === 'founding');
  return available.filter((p) => {
    if (p.id === 'standard') return !founding;
    if (p.id === 'monthly') return account.access?.level !== 'pro';
    return true;
  });
}

export function PlanPicker({ account, wanted }: { account: Account; wanted?: string | null }) {
  const { t, i18n } = useTranslation();
  const { config, failed, retry } = useBillingConfig();
  const [busy, setBusy] = useState<BillingPlanId | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (failed) {
    return (
      <div className="space-y-3">
        <FormError>{t('plans.loadError')}</FormError>
        <Button variant="outline" onClick={retry}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }
  if (!config) {
    return (
      <div className="grid gap-4 sm:grid-cols-2" role="status" aria-label={t('common.loading')}>
        {[0, 1].map((i) => (
          <div key={i} className="h-56 animate-pulse rounded-2xl bg-elevated" />
        ))}
      </div>
    );
  }
  if (!config.enabled) return <p className="text-muted-foreground">{t('plans.unavailable')}</p>;

  const plans = offeredPlans(config.plans, account);
  const standard = config.plans.find((p) => p.id === 'standard');
  const priceOf = (plan: BillingPlan) =>
    formatPrice(plan.amount, plan.currency, i18n.resolvedLanguage ?? 'en');
  const highlighted = plans.some((p) => p.id === wanted) ? wanted : plans.at(-1)?.id;

  const choose = async (plan: BillingPlanId) => {
    if (busy) return;
    setBusy(plan);
    setError(null);
    try {
      const { url } = await api.billingCheckout(plan);
      startPaymentWatch();
      window.location.assign(url);
    } catch (err) {
      setError(errorText(t, err));
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <ul className={cn('grid gap-4', plans.length > 1 && 'sm:grid-cols-2')}>
        {plans.map((plan) => (
          <li
            key={plan.id}
            className={cn(
              'flex flex-col rounded-2xl bg-card p-5 shadow-elevated ring-1',
              plan.id === highlighted ? 'ring-2 ring-primary' : 'ring-border',
            )}
          >
            <h3 className="font-display text-xl font-semibold">{t(`plans.${plan.id}.name`)}</h3>
            <p className="mt-3 font-display text-3xl font-semibold tabular-nums">
              {priceOf(plan)}{' '}
              {plan.kind === 'subscription' && (
                <span className="font-sans text-base font-normal text-muted-foreground">
                  {t('plans.perMonth')}
                </span>
              )}
            </p>
            <p className="mt-2 flex-1 text-sm text-muted-foreground">
              {t(`plans.${plan.id}.desc`, { count: config.founding_limit })}
              {plan.id === 'founding' &&
                standard &&
                ` ${t('plans.later', { price: priceOf(standard) })}`}
            </p>
            {plan.remaining != null && plan.remaining <= FEW_LEFT && (
              <p className="mt-2 text-sm font-semibold text-primary">
                {t('plans.remaining', { count: plan.remaining })}
              </p>
            )}
            <Button
              size="lg"
              className="mt-5 w-full"
              variant={plan.id === highlighted ? 'default' : 'outline'}
              loading={busy === plan.id}
              disabled={busy != null && busy !== plan.id}
              onClick={() => void choose(plan.id)}
            >
              {t(`plans.${plan.id}.cta`)}
            </Button>
          </li>
        ))}
      </ul>
      <FormError>{error}</FormError>
      <ul className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {(t('plans.includes', { returnObjects: true }) as string[]).map((line) => (
          <li key={line} className="flex gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            {line}
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        {t('plans.terms')}{' '}
        <Link to="/legal/refund" className="underline underline-offset-2 hover:text-foreground">
          {t('legal.refund.title')}
        </Link>
        {' · '}
        <Link to="/withdraw" className="underline underline-offset-2 hover:text-foreground">
          {t('withdraw.link')}
        </Link>
      </p>
    </div>
  );
}
