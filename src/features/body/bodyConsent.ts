import { useSyncExternalStore } from 'react';
import { db } from '@/lib/db';
import { updateSettings } from '@/lib/db/queries';
import { getCurrentUserId } from '@/lib/db/session';

/**
 * Το βάρος και οι μετρήσεις λένε κάτι για την υγεία, και ο νόμος θέλει χωριστό «συμφωνώ» πριν
 * αποθηκευτούν. Ρωτάμε όταν πάει κάποιος να τα γράψει, όχι στην εγγραφή.
 */
let answer: ((agreed: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function setQuestion(next: typeof answer): void {
  answer = next;
  for (const listener of listeners) listener();
}

/** `true` αν έχει συμφωνήσει, τώρα ή παλιότερα. */
export async function askBodyConsent(): Promise<boolean> {
  const settings = await db.app_settings.where('user_id').equals(getCurrentUserId()).first();
  if (settings?.body_consent_at) return true;
  answer?.(false);
  return new Promise((resolve) => setQuestion(resolve));
}

export async function answerBodyConsent(agreed: boolean): Promise<void> {
  const reply = answer;
  setQuestion(null);
  if (agreed) await updateSettings({ body_consent_at: new Date().toISOString() });
  reply?.(agreed);
}

export function useBodyQuestion(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => answer !== null,
  );
}
