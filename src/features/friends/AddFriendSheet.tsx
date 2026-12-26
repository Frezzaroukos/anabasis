import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Share2 } from 'lucide-react';
import { renderSVG } from 'uqr';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BottomSheet } from '@/components/ui/sheet';
import { codeText } from '@/features/account/errorText';
import { api, IS_DESKTOP_APP } from '@/lib/api/client';
import type { KnownPerson } from '@/lib/api/types';
import { IS_DEMO } from '@/lib/demo';
import { formatNumber } from '@/lib/number';
import { act, nameOf } from './friends';
import { FriendButton } from './PersonActions';

const canShare = 'share' in navigator;
const ORIGIN = IS_DESKTOP_APP ? 'https://anabasis.axonos.dev' : window.location.origin;

/** Δίπλα δίπλα στο γυμναστήριο: QR. Από μακριά: σύνδεσμος. Αλλιώς, το username του. */
export function AddFriendSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('friends.addTitle')}>
      <div className="space-y-6 px-4 pb-6">
        {open && <MyInvite />}
        <FindPerson />
      </div>
    </BottomSheet>
  );
}

function MyInvite() {
  const { t } = useTranslation();
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.myInvite().then(
      (invite) => setToken(invite.token),
      () => setFailed(true),
    );
  }, []);

  const link = token && `${ORIGIN}/i/${token}`;
  const qr = useMemo(
    () => link && renderSVG(link, { border: 0, whiteColor: 'transparent', blackColor: '#191530' }),
    [link],
  );

  const Icon = copied ? Check : canShare ? Share2 : Copy;
  const share = async () => {
    if (!link) return;
    if (canShare) {
      try {
        await navigator.share({ text: t('friends.shareText'), url: link });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  if (failed) {
    return (
      <p className="rounded-lg bg-card p-4 text-sm text-muted-foreground" role="alert">
        {t(IS_DEMO ? 'errors.demo' : 'friends.inviteOffline')}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl bg-card p-5 sm:flex-row sm:items-center sm:gap-6">
      {/* Λευκό και στο σκούρο θέμα: μερικές κάμερες δεν διαβάζουν ανάποδο QR. */}
      <div
        role="img"
        aria-label={t('friends.qrLabel')}
        className="h-44 w-44 shrink-0 rounded-lg bg-white p-3 [&>svg]:h-full [&>svg]:w-full"
        dangerouslySetInnerHTML={qr ? { __html: qr } : undefined}
      />
      <div className="w-full space-y-3 text-center sm:text-left">
        <p className="text-[15px] leading-snug">{t('friends.inviteHint')}</p>
        <Button size="lg" className="w-full" disabled={!link} onClick={() => void share()}>
          <Icon className="h-5 w-5" aria-hidden />
          {t(copied ? 'friends.linkCopied' : canShare ? 'friends.sendLink' : 'friends.copyLink')}
        </Button>
        <button
          type="button"
          disabled={!token}
          onClick={() => void api.resetInvite().then((invite) => setToken(invite.token), () => {})}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline tap:min-h-11"
        >
          {t('friends.newLink')}
        </button>
      </div>
    </div>
  );
}

function FindPerson() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<KnownPerson[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const text = query.trim();

  useEffect(() => {
    if (text.replace('@', '').length < 2) {
      setFound([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      api.searchPeople(text).then(
        (people) => !stale && setFound(people),
        () => !stale && setFound([]),
      );
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [text]);

  // Ένα ιδιωτικό προφίλ δεν βγαίνει στην αναζήτηση, βρίσκεται όμως με το ακριβές όνομά του.
  const askExact = async (e: FormEvent) => {
    e.preventDefault();
    if (!text) return;
    let accepted = false;
    const error = await act(async () => {
      accepted = (await api.askFriend(text)).status === 'accepted';
    });
    setMessage(
      error === 'not_found'
        ? t('friends.nobody', { name: text })
        : error
          ? codeText(t, error)
          : t(accepted ? 'friends.nowFriends' : 'friends.asked', { name: text }),
    );
    if (!error) setQuery('');
  };

  return (
    <form onSubmit={(e) => void askExact(e)}>
      <label htmlFor="find-friend" className="text-[15px] font-semibold">
        {t('friends.byUsername')}
      </label>
      <div className="mt-2 flex gap-2">
        <Input
          id="find-friend"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setMessage(null);
          }}
          placeholder={t('friends.usernamePlaceholder')}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          maxLength={40}
          className="h-12 flex-1"
        />
        <Button type="submit" size="lg" variant="secondary" disabled={!text}>
          {t('friends.ask')}
        </Button>
      </div>
      {message && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {found.length > 0 && (
        <ul className="mt-3 divide-y divide-border/70 rounded-lg bg-card px-4">
          {found.map((p) => (
            <li key={p.account_id} className="flex items-center gap-3 py-3">
              <Avatar name={p.display_name ?? p.username} url={p.avatar_url} className="h-10 w-10" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{nameOf(p, '')}</span>
                <span className="block truncate text-sm tabular-nums text-muted-foreground">
                  {formatNumber(p.altitude_m)} m
                </span>
              </span>
              {p.friendship === 'friend' ? (
                <span className="text-sm text-muted-foreground">{t('friends.already')}</span>
              ) : (
                <FriendButton
                  person={p}
                  onChange={() => void api.searchPeople(text).then(setFound, () => {})}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
