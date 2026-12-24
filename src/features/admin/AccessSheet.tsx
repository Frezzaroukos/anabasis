import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { BottomSheet } from '@/components/ui/sheet';
import { errorText } from '@/features/account/errorText';
import { FormError } from '@/features/account/fields';
import { api, ApiError } from '@/lib/api/client';
import type { AdminAccess, AdminUser } from '@/lib/api/types';
import { FreeChoice, type FreeOffer } from './FreeChoice';

const accessOf = (offer: FreeOffer): AdminAccess => {
  if (offer.kind === 'days') return { plan: 'pro', days: offer.days };
  if (offer.kind === 'until') return { plan: 'pro', until: offer.until };
  return { plan: 'pro', indefinite: true };
};

/** Δωρεάν πρόσβαση σε έναν λογαριασμό: δίνεται, αλλάζει ημερομηνία ή τελειώνει. */
export function AccessSheet({
  user,
  onClose,
  onChanged,
}: {
  user: AdminUser | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <BottomSheet open={user != null} onClose={onClose} title={user?.email}>
      {user && <AccessForm key={user.id} user={user} onChanged={onChanged} />}
    </BottomSheet>
  );
}

function AccessForm({ user, onChanged }: { user: AdminUser; onChanged: () => void }) {
  const { t } = useTranslation();
  const [offer, setOffer] = useState<FreeOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasGift = user.access.gift ?? user.plan_source === 'admin';

  const save = async (access: AdminAccess) => {
    setBusy(true);
    setError(null);
    try {
      await api.adminSetPlan(user.id, access);
      onChanged();
    } catch (err) {
      const renews = err instanceof ApiError && err.code === 'subscription_active';
      setError(renews ? t('codes.accessRenews') : errorText(t, err));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (offer) void save(accessOf(offer));
  };

  return (
    <form onSubmit={submit} className="space-y-5 p-4">
      <FreeChoice value={offer} onChange={setOffer} />
      <p className="text-sm text-muted-foreground">{t('codes.accessNote')}</p>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!offer} loading={busy}>
          {t('common.save')}
        </Button>
        {hasGift && (
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => void save({ plan: 'free' })}
          >
            {t('codes.endNow')}
          </Button>
        )}
      </div>
    </form>
  );
}
