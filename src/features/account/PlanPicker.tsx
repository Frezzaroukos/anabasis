import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { api } from '@/lib/api/client';
import type { Account, BillingConfig, BillingPlan, BillingPlanId } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/lib/money';
import { cn } from '@/lib/utils';
import { SellerLine } from '@/features/legal/SellerLine';
import { chargeText } from './chargeText';
import { errorText } from './errorText';
import { FormError } from './fields';
import { discounted, discountText } from './offerText';
import { startPaymentWatch } from './paymentWatch';
import { useBillingConfig } from './useBillingConfig';

/** Κάτω από τόσες θέσεις, το «απομένουν Ν» βοηθά κάποιον να αποφασίσει. */
const FEW_LEFT = 50;

/**
 * Τα πακέτα που έχουν νόημα για αυτόν τον λογαριασμό. Το «founding» και το κανονικό
 * εφάπαξ είναι το ίδιο προϊόν: όσο υπάρχουν θέσεις δείχνουμε μόνο το φθηνό. Όποιος έχει
 * ήδη συνδρομή την αλλάζει από τη σελίδα του Stripe, οπότε εδώ μένει μόνο το εφάπαξ.
 */
function offeredPlans(plans: BillingPlan[], account: Account): BillingPlan[] {
  const available = plans.filter((p) => p.available);
  const founding = available.some((p) => p.id === 'founding');
  return available.filter((p) => {
    if (p.id === 'standard') return !founding;
    return p.kind === 'lifetime' || account.access?.level !== 'pro';
  });
}

export function PlanPicker({ account, wanted }: { account: Account; wanted?: string | null }) {
  const { t } = useTranslation();
  const { config, failed, retry } = useBillingConfig();

  if (failed) {
    return (
      <div className="space-y-3">
        <FormError>{t('plans.loadError')}</FormError>
        <Button variant="secondary" onClick={retry}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }
  if (!config) {
    return (
      <div className="space-y-2.5" role="status" aria-label={t('common.loading')}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-xl bg-card" />
        ))}
      </div>
    );
  }
  if (config.plans.length === 0) {
    return <p className="text-muted-foreground">{t('plans.unavailable')}</p>;
  }
  return <Choices key={config.plans.length} account={account} config={config} wanted={wanted} />;
}

function Choices({
  account,
  config,
  wanted,
}: {
  account: Account;
  config: BillingConfig;
  wanted?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const plans = offeredPlans(config.plans, account);
  const [chosen, setChosen] = useState<BillingPlanId | undefined>(
    () => (plans.find((p) => p.id === wanted) ?? plans.find((p) => p.id === 'yearly') ?? plans[0])?.id,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const price = (cents: number) => formatPrice(cents, 'eur', i18n.resolvedLanguage ?? 'en');
  const monthly = config.plans.find((p) => p.id === 'monthly');
  const picked = plans.find((p) => p.id === chosen);

  const { discount } = account;
  const now = (plan: BillingPlan) =>
    discount ? discounted(plan.amount, discount.percent) : plan.amount;

  const detail = (plan: BillingPlan): string => {
    // Όποιος έχει έκπτωση μόνο στην πρώτη πληρωμή πρέπει να ξέρει και τη δεύτερη.
    if (discount && plan.kind === 'subscription') {
      return discount.every_payment
        ? t('plans.discount.every', { price: price(plan.amount) })
        : t('plans.discount.first', { price: price(plan.amount) });
    }
    if (plan.id === 'yearly') {
      const each = t('plans.yearly.each', { price: price(plan.amount / 12) });
      const saves = monthly ? Math.round((1 - plan.amount / (monthly.amount * 12)) * 100) : 0;
      const less = saves > 0 ? [t('plans.yearly.saves', { percent: saves })] : [];
      return [each, ...less, t('plans.yearly.desc')].join(' ');
    }
    if (plan.id !== 'founding') return t(`plans.${plan.id}.desc`);
    if (plan.remaining != null && plan.remaining <= FEW_LEFT) {
      return t('plans.remaining', { count: plan.remaining });
    }
    return t('plans.founding.desc', { count: config.founding_limit });
  };

  const pay = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.billingCheckout(chosen);
      startPaymentWatch();
      window.location.assign(url);
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void pay(e)} className="space-y-5">
      {discount && (
        <p className="rounded-xl bg-primary/10 p-4 text-sm font-medium">
          {discountText(t, discount)}
        </p>
      )}
      <fieldset disabled={!config.enabled} className="space-y-2.5">
        <legend className="sr-only">{t('plans.heading.trial')}</legend>
        {plans.map((plan) => (
          <label
            key={plan.id}
            className={cn(
              'flex items-center gap-4 rounded-xl bg-card p-4.5 shadow-elevated transition-shadow has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
              config.enabled && 'cursor-pointer has-[:checked]:ring-2 has-[:checked]:ring-primary',
            )}
          >
            {config.enabled && (
              <>
                <input
                  type="radio"
                  name="plan"
                  value={plan.id}
                  checked={chosen === plan.id}
                  onChange={() => setChosen(plan.id)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="h-6 w-6 shrink-0 rounded-full border-2 border-foreground/25 transition-all peer-checked:border-[7px] peer-checked:border-primary"
                />
              </>
            )}
            <span className="min-w-0 flex-1">
              <span className="block font-display text-lg font-bold leading-tight">
                {t(`plans.${plan.id}.name`)}
              </span>
              <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">
                {detail(plan)}
              </span>
            </span>
            <span className="shrink-0 text-right font-display text-xl font-bold">
              {discount && (
                <s className="block text-sm font-medium text-muted-foreground">{price(plan.amount)}</s>
              )}
              {price(now(plan))}
            </span>
          </label>
        ))}
      </fieldset>
      {config.enabled && picked && (
        <div className="space-y-4">
          <p aria-live="polite" className="text-[15px] leading-relaxed">
            {chargeText(t, picked, account, price)} {t('plans.charge.final')}
          </p>
          <FormError>{error}</FormError>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {t('plans.continue')}
          </Button>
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
          <SellerLine seller={config.seller} />
        </div>
      )}
      <ul className="grid gap-x-6 gap-y-2.5 text-[15px] sm:grid-cols-2">
        {(t('plans.includes', { returnObjects: true }) as string[]).map((line) => (
          <li key={line} className="flex gap-2.5">
            <Check className="mt-0.5 h-4.5 w-4.5 shrink-0 text-primary" aria-hidden />
            {line}
          </li>
        ))}
      </ul>
    </form>
  );
}
