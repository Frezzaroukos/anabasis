import type { TFunction } from 'i18next';
import type { Account, BillingPlan } from '@/lib/api/types';
import { formatDay } from '@/lib/format';
import { discounted } from './offerText';

/** Όσο ζητά και ο server (`MIN_TRIAL_AHEAD`): με λιγότερες μέρες μπροστά χρεώνει αμέσως. */
const TRIAL_AHEAD_MS = 49 * 3_600_000;

/** Μέσα στη δοκιμή ή σε δώρο, η πρώτη χρέωση περιμένει να τελειώσει. */
function firstCharge({ access }: Account, now: number): string | null {
  if (!access?.until || access.level === 'pro') return null;
  return Date.parse(access.until) - now > TRIAL_AHEAD_MS ? access.until : null;
}

/** Τι θα χρεωθεί, πότε, και τι γίνεται μετά: το διαβάζει κανείς λίγο πριν πατήσει. */
export function chargeText(
  t: TFunction,
  plan: BillingPlan,
  account: Account,
  price: (cents: number) => string,
  now = Date.now(),
): string {
  const { discount } = account;
  const first = price(discount ? discounted(plan.amount, discount.percent) : plan.amount);
  if (plan.kind === 'lifetime') return t('plans.charge.once', { price: first });
  const day = firstCharge(account, now);
  const start = day
    ? t('plans.charge.trial', { price: first, date: formatDay(day) })
    : t('plans.charge.now', { price: first });
  const later = discount?.every_payment ? first : price(plan.amount);
  return `${start} ${t(`plans.charge.${plan.id}`, { price: later })}`;
}
