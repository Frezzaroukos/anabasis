import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { BottomSheet } from '@/components/ui/sheet';
import { errorText } from '@/features/account/errorText';
import { FormError } from '@/features/account/fields';
import { ApiError } from '@/lib/api/client';
import type { MyProfile, ProfilePatch } from '@/lib/api/types';
import { readAvatarFile } from './avatarFile';
import { saveProfile, suggestUsername } from './profile';

/** Όλα όσα βλέπουν οι άλλοι για μένα, σε μία φόρμα. */
export function EditProfileSheet({
  open,
  profile,
  onClose,
  onSaved,
}: {
  open: boolean;
  profile: MyProfile;
  onClose: () => void;
  onSaved: (profile: MyProfile) => void;
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('profile.edit')}>
      <EditForm key={String(open)} profile={profile} onSaved={onSaved} />
    </BottomSheet>
  );
}

function EditForm({ profile, onSaved }: { profile: MyProfile; onSaved: (profile: MyProfile) => void }) {
  const { t } = useTranslation();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(profile.display_name ?? '');
  const [username, setUsername] = useState(profile.username ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [picture, setPicture] = useState(profile.avatar_url);
  const [open, setOpen] = useState(profile.share_profile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'username' | 'form'; text: string } | null>(null);
  const suggestion = username ? '' : suggestUsername(name);

  const pick = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      setPicture(await readAvatarFile(chosen));
      setError(null);
    } catch {
      setError({ field: 'form', text: t('errors.invalid_avatar') });
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (open && !username.trim()) {
      return setError({ field: 'username', text: t('profile.openNeedsUsername') });
    }
    const patch: ProfilePatch = {};
    if (name.trim() !== (profile.display_name ?? '')) patch.display_name = name;
    if (username.trim() !== (profile.username ?? '')) patch.username = username;
    if (bio.trim() !== (profile.bio ?? '')) patch.bio = bio;
    if (picture !== profile.avatar_url) patch.avatar_url = picture ?? '';
    if (open !== profile.share_profile) patch.share_profile = open;
    setBusy(true);
    setError(null);
    try {
      onSaved(Object.keys(patch).length > 0 ? await saveProfile(patch) : profile);
    } catch (err) {
      const isName = err instanceof ApiError && /username/.test(err.code);
      setError({ field: isName ? 'username' : 'form', text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-5 px-4 pb-6">
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => file.current?.click()}
          aria-label={t('profile.changePicture')}
          className="relative shrink-0 rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Avatar name={name || profile.username} url={picture} className="h-20 w-20 text-3xl" />
          <span className="absolute -bottom-0.5 -right-0.5 grid h-8 w-8 place-items-center rounded-full bg-foreground text-background">
            <Camera className="h-4 w-4" aria-hidden />
          </span>
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => file.current?.click()}>
            {t('profile.changePicture')}
          </Button>
          {picture && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setPicture(null)}>
              <Trash2 className="h-4 w-4" aria-hidden />
              {t('profile.removePicture')}
            </Button>
          )}
        </div>
      </div>

      <Field label={t('profile.name')} hint={t('profile.nameHint')}>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={40}
          className="h-12"
        />
      </Field>

      <Field
        label={t('profile.username')}
        hint={t('profile.usernameHint')}
        error={error?.field === 'username' ? error.text : undefined}
      >
        <Input
          value={username}
          onChange={(e) => {
            setUsername(e.target.value.replace(/\s+/g, '_').toLowerCase());
            setError(null);
          }}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          maxLength={20}
          className="h-12"
        />
      </Field>
      {suggestion && (
        <button
          type="button"
          onClick={() => setUsername(suggestion)}
          className="-mt-2 rounded-full bg-card px-4 py-2 text-sm font-medium hover:bg-accent tap:min-h-11"
        >
          {t('profile.useSuggestion', { username: suggestion })}
        </button>
      )}

      <Field label={t('profile.bio')} hint={`${bio.length}/160`}>
        <Textarea
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={160}
          rows={2}
          placeholder={t('profile.bioPlaceholder')}
        />
      </Field>

      <div>
        <p className="mb-2 text-sm font-medium">{t('profile.visibility')}</p>
        <Segmented
          label={t('profile.visibility')}
          value={open ? 'all' : 'friends'}
          onChange={(value) => setOpen(value === 'all')}
          options={[
            { value: 'friends', label: t('profile.friendsOnly') },
            { value: 'all', label: t('profile.everyone') },
          ]}
        />
        <p className="mt-2 text-sm text-muted-foreground">
          {t(open ? 'profile.everyoneHint' : 'profile.friendsOnlyHint')}
        </p>
      </div>

      <FormError>{error?.field === 'form' ? error.text : null}</FormError>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {t('common.save')}
      </Button>
    </form>
  );
}
