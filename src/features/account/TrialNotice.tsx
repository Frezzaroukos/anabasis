import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { trialDaysLeft, useAccount } from '@/lib/api/session';

/** Από πότε το λέμε στην αρχική· νωρίτερα θα ήταν πίεση, όχι πληροφορία. */
const SHOW_FROM_DAYS = 5;

export function TrialNotice() {
  const { t } = useTranslation();
  const account = useAccount();
  const days = account && trialDaysLeft(account);
  if (days == null || days > SHOW_FROM_DAYS) return null;
  return (
    <Link
      to="/plans"
      className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-primary/8 px-4 py-3 text-sm transition-colors hover:bg-primary/12 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span>{t('plans.trialLeft', { count: days })}</span>
      <span className="shrink-0 font-semibold text-primary">{t('account.seePlans')}</span>
    </Link>
  );
}
