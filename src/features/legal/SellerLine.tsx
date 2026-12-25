import { useTranslation } from 'react-i18next';
import type { Seller } from '@/lib/api/types';
import { cn } from '@/lib/utils';

/** Ποιος πουλά, με όσα ζητά ο νόμος πριν από κάθε αγορά. Τα γράφει ο server μετά την έναρξη. */
export function SellerLine({ seller, className }: { seller?: Seller | null; className?: string }) {
  const { t } = useTranslation();
  if (!seller) return null;
  return <p className={cn('text-sm text-muted-foreground', className)}>{t('legal.seller', { ...seller })}</p>;
}
