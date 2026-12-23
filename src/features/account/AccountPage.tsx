import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAccount } from '@/lib/api/session';
import { getCurrentProfile, renameProfile } from '@/lib/db/queries';
import { syncNow, useSyncStatus } from '@/lib/sync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, SectionTitle } from '@/components/ui/Section';
import { CrossLink, SettingsHeader } from '@/features/settings/components/SettingsList';
import { DevicesCard } from './DevicesCard';
import { Field } from './fields';
import { LeaveCard } from './LeaveCard';
import { PasswordCard } from './PasswordCard';
import { PlanCard } from './PlanCard';

export function AccountPage() {
  const { t } = useTranslation();
  const account = useAccount();
  if (!account) return null;

  return (
    <div className="space-y-6">
      <SettingsHeader title={t('account.title')} description={account.email} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0 space-y-4">
          <PlanCard account={account} />
          <NameCard />
          <SyncCard />
        </div>
        <div className="min-w-0 space-y-4">
          <PasswordCard account={account} />
          <DevicesCard />
          <LeaveCard account={account} />
        </div>
      </div>
      {account.role === 'admin' && <CrossLink to="/admin" label={t('account.adminLink')} />}
    </div>
  );
}

/** Το όνομα με το οποίο χαιρετά η αρχική. Το δημόσιο όνομα ζει στην Κοινότητα. */
function NameCard() {
  const { t } = useTranslation();
  const profile = useLiveQuery(() => getCurrentProfile(), []);
  const saved = profile?.display_name ?? '';
  const [name, setName] = useState('');
  useEffect(() => setName(saved), [saved]);

  return (
    <Card>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (profile) void renameProfile(profile.id, name);
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label={t('account.name')}>
            <Input
              value={name}
              autoComplete="given-name"
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              className="h-11"
            />
          </Field>
        </div>
        <Button type="submit" variant="outline" disabled={!profile || name.trim() === saved}>
          {t('common.save')}
        </Button>
      </form>
    </Card>
  );
}

function SyncCard() {
  const { t, i18n } = useTranslation();
  const sync = useSyncStatus();
  return (
    <Card>
      <SectionTitle>{t('account.sync')}</SectionTitle>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm" role="status">
          {t(`account.syncState_${sync.state}`)}
          {sync.lastSyncAt && (
            <span className="block text-xs text-muted-foreground">
              {t('account.syncedAt', {
                date: new Date(sync.lastSyncAt).toLocaleString(i18n.resolvedLanguage, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </span>
          )}
        </p>
        <Button
          variant="outline"
          className="shrink-0"
          loading={sync.state === 'syncing'}
          onClick={() => void syncNow()}
        >
          {t('account.syncNow')}
        </Button>
      </div>
    </Card>
  );
}
