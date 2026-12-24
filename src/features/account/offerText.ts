import type { TFunction } from 'i18next';
import type { Discount, Offer } from '@/lib/api/types';
import { formatDay } from '@/lib/format';

/** «Δωρεάν ως τις 30 Ιουνίου», «Έκπτωση 30% στην πρώτη πληρωμή». */
export function offerText(t: TFunction, offer: Offer): string {
  switch (offer.kind) {
    case 'days':
      return t('codes.offer.days', { count: offer.days });
    case 'until':
      return t('codes.offer.until', { date: formatDay(offer.until) });
    case 'open':
      return t('codes.offer.open');
    case 'discount':
      return discountText(t, offer);
  }
}

export const discountText = (t: TFunction, { percent, every_payment }: Discount): string =>
  t(every_payment ? 'codes.offer.every' : 'codes.offer.first', { percent });

/** Όπως το υπολογίζει το Stripe: στρογγυλεύει την έκπτωση, όχι το υπόλοιπο. */
export const discounted = (cents: number, percent: number): number =>
  cents - Math.round((cents * percent) / 100);
