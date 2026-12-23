import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Flag, UserMinus } from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { BottomSheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast-context';
import { api } from '@/lib/api/client';
import type { KnownPerson, ReportReason } from '@/lib/api/types';
import { codeText } from '@/features/account/errorText';
import { act, nameOf } from './friends';

const REASONS: ReportReason[] = ['spam', 'harassment', 'nudity', 'impersonation', 'other'];

/** Προσθήκη, αποδοχή, απόρριψη: ό,τι ταιριάζει στη σχέση που έχετε τώρα. */
export function FriendButton({
  person,
  onChange,
}: {
  person: KnownPerson;
  onChange?: () => void;
}) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const { account_id: id, username } = person;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    const error = await act(action);
    setBusy(false);
    if (error) showToast({ message: codeText(t, error) });
    else onChange?.();
  };

  if (person.friendship === 'in') {
    return (
      <span className="flex shrink-0 gap-2">
        <Button size="sm" loading={busy} onClick={() => void run(() => api.acceptFriend(id))}>
          {t('friends.accept')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api.removeFriend(id))}>
          {t('friends.decline')}
        </Button>
      </span>
    );
  }
  if (person.friendship === 'out') {
    return (
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(() => api.removeFriend(id))}>
        {t('friends.cancel')}
      </Button>
    );
  }
  if (person.friendship === null && username) {
    return (
      <Button size="sm" loading={busy} onClick={() => void run(() => api.askFriend(username))}>
        {t('friends.add')}
      </Button>
    );
  }
  return null;
}

/** Όσα δεν θέλει κανείς να πατήσει κατά λάθος: διαγραφή, αποκλεισμός, αναφορά. */
export function PersonMenu({ person, onGone }: { person: KnownPerson; onGone?: () => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [asking, setAsking] = useState<'remove' | 'block' | 'report' | null>(null);
  const name = nameOf(person, t('friends.someone'));
  const close = () => setAsking(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    close();
    const error = await act(action);
    showToast({ message: error ? codeText(t, error) : done });
    if (!error) onGone?.();
  };

  const ask = (what: 'remove' | 'block' | 'report') => () => setAsking(what);

  return (
    <>
      <ActionMenu
        name={name}
        actions={[
          ...(person.friendship === 'friend'
            ? [{ label: t('friends.remove'), Icon: UserMinus, onSelect: ask('remove') }]
            : []),
          { label: t('friends.block'), Icon: Ban, onSelect: ask('block') },
          { label: t('friends.report'), Icon: Flag, onSelect: ask('report') },
        ]}
      />
      <ConfirmDialog
        open={asking === 'remove'}
        title={t('friends.removeTitle', { name })}
        description={t('friends.removeText')}
        confirmLabel={t('friends.remove')}
        cancelLabel={t('common.cancel')}
        onCancel={close}
        onConfirm={() =>
          void run(() => api.removeFriend(person.account_id), t('friends.removed', { name }))
        }
      />
      <ConfirmDialog
        open={asking === 'block'}
        title={t('friends.blockTitle', { name })}
        description={t('friends.blockText')}
        confirmLabel={t('friends.block')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={close}
        onConfirm={() =>
          void run(() => api.block(person.account_id), t('friends.blocked', { name }))
        }
      />
      <BottomSheet
        open={asking === 'report'}
        onClose={close}
        title={t('friends.reportTitle', { name })}
      >
        <ReportForm
          onSend={(reason, note) =>
            void act(() => api.report(person.account_id, reason, note)).then((error) => {
              close();
              showToast({ message: error ? codeText(t, error) : t('friends.reported') });
            })
          }
        />
      </BottomSheet>
    </>
  );
}

function ReportForm({ onSend }: { onSend: (reason: ReportReason, note: string) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<ReportReason>();
  const [note, setNote] = useState('');
  return (
    <form
      className="space-y-4 px-4 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) onSend(reason, note.trim());
      }}
    >
      <p className="text-sm text-muted-foreground">{t('friends.reportText')}</p>
      <Segmented
        label={t('friends.reason')}
        value={reason}
        onChange={setReason}
        options={REASONS.map((value) => ({ value, label: t(`friends.reasons.${value}`) }))}
        className="flex-wrap"
      />
      <Field label={t('friends.note')}>
        <Textarea value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Button type="submit" className="w-full" disabled={!reason}>
        {t('friends.sendReport')}
      </Button>
    </form>
  );
}
