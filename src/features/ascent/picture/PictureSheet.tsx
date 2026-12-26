import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { BottomSheet } from '@/components/ui/sheet';
import { useToast } from '@/components/ui/toast-context';
import { saveFile } from '@/lib/download';
import { pictureFile } from './draw';
import { lightAt, LIGHTS, type Light } from './light';
import type { Shot } from './pictures';

export type Subject = 'climb' | 'record';

const TRY = new File([''], 'anabasis.png', { type: 'image/png' });
const canShare = () => navigator.canShare?.({ files: [TRY] }) === true;

/** Η εικόνα πριν φύγει: τι δείχνει, με ποιο φως, και μετά κοινοποίηση ή αποθήκευση. */
export function PictureSheet({
  open,
  onClose,
  shots,
  takenAt,
}: {
  open: boolean;
  onClose: () => void;
  /** Το ρεκόρ είναι επιλογή του χρήστη, γιατί δείχνει κιλά. */
  shots: { climb: Shot | null; record?: Shot | null };
  /** Με το φως αυτής της ώρας ξεκινά. */
  takenAt: Date;
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('picture.title')}>
      {open && shots.climb && <Preview climb={shots.climb} record={shots.record} takenAt={takenAt} />}
    </BottomSheet>
  );
}

function Preview({ climb, record, takenAt }: { climb: Shot; record?: Shot | null; takenAt: Date }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  // Ό,τι έδειχνε η σελίδα όταν άνοιξε το παράθυρο· μια νέα ανάγνωση της βάσης δεν το ξαναζωγραφίζει.
  const [shots] = useState({ climb, record });
  const [subject, setSubject] = useState<Subject>('climb');
  const [light, setLight] = useState<Light>(() => lightAt(takenAt));
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const shot = (subject === 'record' && shots.record) || shots.climb;

  useEffect(() => {
    let stale = false;
    pictureFile({ ...shot, light }).then(
      (file) => !stale && setPicture({ file, url: URL.createObjectURL(file) }),
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [shot, light]);
  useEffect(() => () => URL.revokeObjectURL(picture?.url ?? ''), [picture]);

  // Μόνο το αρχείο: με κείμενο δίπλα του, μερικές εφαρμογές δεν δέχονται την εικόνα.
  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) await save(file);
    }
  };
  const save = async (file: File) => {
    if (await saveFile(file)) showToast({ message: t('picture.saved') });
  };

  if (failed) {
    return (
      <p role="alert" className="px-4 py-8 text-center text-[15px]">
        {t('picture.failed')}
      </p>
    );
  }
  const { headline, lines } = shot.caption;
  return (
    <div className="space-y-4 px-4 pb-5 pt-4">
      <div className="mx-auto aspect-[9/16] h-[min(50dvh,30rem)] overflow-hidden rounded-xl bg-muted shadow-elevated">
        {picture && (
          <img src={picture.url} alt={[headline, ...lines].join(', ')} className="h-full w-full object-cover" />
        )}
      </div>
      {shots.record && (
        <Segmented
          label={t('picture.shows')}
          value={subject}
          onChange={setSubject}
          options={[
            { value: 'climb', label: t('picture.climb') },
            { value: 'record', label: t('picture.record') },
          ]}
        />
      )}
      <Segmented
        label={t('picture.lightLabel')}
        value={light}
        onChange={setLight}
        options={LIGHTS.map((value) => ({ value, label: t(`picture.light.${value}`) }))}
      />
      <div className="flex gap-2.5">
        {canShare() && (
          <Button size="lg" className="min-w-0 flex-1 px-3" disabled={!picture} onClick={() => void share(picture!.file)}>
            <Share2 className="h-5 w-5" aria-hidden />
            {t('share.share')}
          </Button>
        )}
        <Button
          size="lg"
          variant={canShare() ? 'secondary' : 'default'}
          className="min-w-0 flex-1 px-3"
          disabled={!picture}
          onClick={() => void save(picture!.file)}
        >
          <Download className="h-5 w-5" aria-hidden />
          {t('picture.save')}
        </Button>
      </div>
    </div>
  );
}
