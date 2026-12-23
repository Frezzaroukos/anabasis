import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { BillingConfig } from '@/lib/api/types';

/** Τιμές, δοκιμή και διαθέσιμα πλάνα, όπως τα έχει ορίσει ο server. */
export function useBillingConfig() {
  const [config, setConfig] = useState<BillingConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    api.billingConfig().then(
      (c) => current && setConfig(c),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  return { config, failed, retry: () => setAttempt((n) => n + 1) };
}
