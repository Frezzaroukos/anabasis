import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { BottomSheet } from '@/components/ui/sheet';
import { errorText } from '@/features/account/errorText';
import { FormError } from '@/features/account/fields';
import { api } from '@/lib/api/client';
import type { AdminUser } from '@/lib/api/types';

/** Νέο email σε λογαριασμό που έχασε το παλιό: ο κάτοχός του δεν μπορεί πια να το αλλάξει. */
export function EmailSheet({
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
      {user && <EmailForm key={user.id} user={user} onChanged={onChanged} />}
    </BottomSheet>
  );
}

function EmailForm({ user, onChanged }: { user: AdminUser; onChanged: () => void }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.adminSetEmail(user.id, email.trim());
      onChanged();
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5 p-4">
      <Field label={t('account.newEmail')} hint={t('admin.changeEmailNote')}>
        <Input
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          autoFocus
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <FormError>{error}</FormError>
      <Button type="submit" loading={busy}>
        {t('common.save')}
      </Button>
    </form>
  );
}
