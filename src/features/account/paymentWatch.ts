import { useEffect, useState } from 'react';
import { readStoredAuth } from '@/lib/api/client';

const KEY = 'anabasis.checkout';
const POLL_MS = 2_500;
const GIVE_UP_MS = 90_000;
/** Η σελίδα πληρωμής του Stripe κλείνει σε 32 λεπτά, κι άλλα λίγα για να φτάσει το νέο. */
const CHECKOUT_LIFETIME_MS = 35 * 60_000;

/** Τι πλήρωνε ο λογαριασμός όταν έφυγε για το Stripe. */
interface Pending {
  level: string | undefined;
  until: number;
}

export function startPaymentWatch(now = Date.now()): void {
  const pending: Pending = {
    level: readStoredAuth()?.account.access?.level,
    until: now + CHECKOUT_LIFETIME_MS,
  };
  localStorage.setItem(KEY, JSON.stringify(pending));
}

export function stopPaymentWatch(): void {
  localStorage.removeItem(KEY);
}

function readPending(): Pending | null {
  try {
    const pending = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Pending | null;
    return pending && pending.until > Date.now() ? pending : null;
  } catch {
    return null;
  }
}

export type PaymentState = 'none' | 'waiting' | 'paid' | 'slow';

/**
 * Μετά το Stripe η πληρωμή φτάνει στον server με webhook, λίγα δευτερόλεπτα μετά
 * την επιστροφή του χρήστη. Στο iPhone, με την εφαρμογή στην αρχική οθόνη, η
 * επιστροφή γίνεται σε άλλο παράθυρο: εδώ απλώς ξαναφαίνεται η σελίδα. Γι' αυτό
 * ρωτάμε και στα δύο, όχι μόνο όταν το λέει η διεύθυνση.
 */
export function usePaymentState(returned: boolean): PaymentState {
  const [state, setState] = useState<PaymentState>(returned ? 'waiting' : 'none');

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const poll = async (startedAt: number, announced: boolean) => {
      const pending = readPending();
      if (stopped || (!pending && !announced)) return;
      try {
        const { refreshAccount } = await import('@/lib/api/auth');
        const level = (await refreshAccount()).access?.level;
        const paid = level === 'lifetime' || (level === 'pro' && pending?.level !== 'pro');
        if (stopped) return;
        if (paid) {
          stopPaymentWatch();
          setState('paid');
          return;
        }
      } catch {
        /* χωρίς δίκτυο: ξαναδοκιμάζει */
      }
      if (Date.now() - startedAt < GIVE_UP_MS) {
        timer = setTimeout(() => void poll(startedAt, announced), POLL_MS);
      } else if (announced) {
        setState('slow');
      }
    };

    const start = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') void poll(Date.now(), returned);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', start);
    };
  }, [returned]);

  return state;
}
