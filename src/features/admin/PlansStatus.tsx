import { useTranslation } from 'react-i18next';
import { useBillingConfig } from '@/features/account/useBillingConfig';
import type { BillingConfig } from '@/lib/api/types';
import { formatDay } from '@/lib/format';

const stateOf = ({ enabled, opens_at, plans }: BillingConfig) => {
  if (enabled) return 'open';
  if (opens_at) return 'opens';
  return plans.length > 0 ? 'closed' : 'none';
};

/** Αν πουλιούνται συνδρομές τώρα. Μια λάθος τιμή στο Stripe τις έκλεινε χωρίς να το πει πουθενά. */
export function PlansStatus() {
  const { t } = useTranslation();
  const { config } = useBillingConfig();
  if (!config) return null;
  const state = stateOf(config);
  return (
    <p className={state === 'none' ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
      {t(`admin.plans.${state}`, {
        date: config.opens_at ? formatDay(config.opens_at) : '',
        count: config.trial_days,
      })}
    </p>
  );
}
