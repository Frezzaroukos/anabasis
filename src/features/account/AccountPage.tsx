import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, SectionTitle } from '@/components/ui/Section';
import { useToast } from '@/components/ui/toast-context';
import { EditProfileSheet } from '@/features/profile/EditProfileSheet';
import { CrossLink } from '@/features/settings/components/SettingsList';
import { api } from '@/lib/api/client';
import { useAccount } from '@/lib/api/session';
import type { Account, MyProfile } from '@/lib/api/types';
import { formatMoment } from '@/lib/format';
import { syncNow, useSyncStatus } from '@/lib/sync';
import { DevicesCard } from './DevicesCard';
import { errorText } from './errorText';
import { LeaveCard } from './LeaveCard';
import { PlanCard } from './PlanCard';
import { SignInCard } from './SignInCard';

export function AccountPage() {
  const { t } = useTranslation();
  const account = useAccount();
  if (!account) return null;

  return (
    <div className="space-y-6">
      <PageHeader title={t('account.title')} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0 space-y-4">
          <IdentityCard account={account} />
          <SignInCard account={account} />
          <PlanCard account={account} />
        </div>
        <div className="min-w-0 space-y-4">
          <DevicesCard />
          <SyncCard />
          <LeaveCard account={account} />
        </div>
      </div>
      {account.role === 'admin' && <CrossLink to="/admin" label={t('account.adminLink')} />}
    </div>
  );
}

/** Όνομα, φωτογραφία και ποιος τα βλέπει. Μένει ανοιχτό και χωρίς ενεργό πλάνο. */
function IdentityCard({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { display_name: name, username, avatar_url } = account;

  const edit = async () => {
    setBusy(true);
    try {
      setProfile(await api.myProfile());
      setOpen(true);
    } catch (err) {
      showToast({ message: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="flex items-center gap-4">
        <Avatar name={name ?? username ?? account.email} url={avatar_url} className="h-14 w-14 text-xl" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-display text-lg font-bold leading-tight">
            {name ?? t('profile.noName')}
          </p>
          {username && <p className="truncate text-sm text-muted-foreground">@{username}</p>}
        </div>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void edit()}>
          {t('account.change')}
        </Button>
      </div>
      {profile && (
        <EditProfileSheet
          open={open}
          profile={profile}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            showToast({ message: t('profile.saved') });
          }}
        />
      )}
    </Card>
  );
}

function SyncCard() {
  const { t } = useTranslation();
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
                date: formatMoment(sync.lastSyncAt),
              })}
            </span>
          )}
        </p>
        <Button
          variant="outline"
          className="shrink-0"
          disabled={sync.state === 'syncing'}
          onClick={() => void syncNow()}
        >
          {t('account.syncNow')}
        </Button>
      </div>
    </Card>
  );
}
