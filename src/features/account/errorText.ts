import type { TFunction } from 'i18next';
import { ApiError, NetworkError } from '@/lib/api/client';

/** Μήνυμα για άνθρωπο από οποιοδήποτε σφάλμα· οι κωδικοί είναι του συμβολαίου. */
export function errorText(t: TFunction, err: unknown): string {
  if (err instanceof NetworkError) return t('errors.network');
  if (err instanceof ApiError) return codeText(t, err.code);
  return t('errors.generic');
}

export function codeText(t: TFunction, code: string): string {
  return t([`errors.${code}`, 'errors.generic']);
}
