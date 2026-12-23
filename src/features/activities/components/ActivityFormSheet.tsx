import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from '@/components/ui/sheet';
import { Field, FieldGroup, Input } from '@/components/ui/input';
import { SwitchRow } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { createActivity, updateActivity } from '@/lib/db/queries';
import type { Activity } from '@/lib/db/types';
import { ACTIVITY_ICONS, ACTIVITY_ICON_NAMES } from '@/components/activityIcons';
import { ACTIVITY_COLOR_NAME_KEY, ACTIVITY_DOT_COLORS } from '../utils';

interface ActivityFormSheetProps {
  open: boolean;
  onClose: () => void;
  /** Δίνεται μόνο σε επεξεργασία — η δημιουργία δεν έχει `activity`. */
  activity?: Activity | null;
}

const DEFAULTS = {
  icon: 'dumbbell',
  dot_class: ACTIVITY_DOT_COLORS[0],
};

/**
 * Φόρμα δραστηριότητας — δημιουργία ΚΑΙ επεξεργασία (και των builtin).
 */
export function ActivityFormSheet({ open, onClose, activity = null }: ActivityFormSheetProps) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState(DEFAULTS.icon);
  const [dotClass, setDotClass] = useState<string>(DEFAULTS.dot_class);
  const [usesSets, setUsesSets] = useState(false);
  const [tracksDistance, setTracksDistance] = useState(false);
  const [busy, setBusy] = useState(false);

  // Ξαναγεμίζει τη φόρμα κάθε φορά που ανοίγει (νέα δραστηριότητα ή edit).
  useEffect(() => {
    if (!open) return;
    setLabel(activity?.label ?? '');
    setIcon(activity?.icon ?? DEFAULTS.icon);
    setDotClass(activity?.dot_class ?? DEFAULTS.dot_class);
    setUsesSets(activity?.uses_sets ?? false);
    setTracksDistance(activity?.tracks_distance ?? false);
  }, [open, activity]);

  const valid = label.trim() !== '';

  const onSubmit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const name = label.trim();
      const details = {
        icon: icon.trim() || DEFAULTS.icon,
        dot_class: dotClass,
        uses_sets: usesSets,
        tracks_distance: tracksDistance,
      };
      if (!activity) {
        await createActivity({ label: name, ...details });
      } else {
        // Το όνομα μιας έτοιμης ήρθε μεταφρασμένο. Αν δεν το άλλαξε, δεν σώζεται:
        // αλλιώς θα κλείδωνε στη γλώσσα που είχε τώρα.
        const renamed = name === activity.label ? {} : { label: name };
        await updateActivity(activity.id, { ...details, ...renamed });
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={activity ? t('activities.edit') : t('activities.new')}
    >
      <div className="space-y-4 px-4 pb-6">
        <Field label={t('activities.label')}>
          <Input
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('activities.labelPlaceholder')}
          />
        </Field>

        <FieldGroup label={t('activities.icon')}>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('activities.icon')}>
            {ACTIVITY_ICON_NAMES.map((name) => {
              const Icon = ACTIVITY_ICONS[name]!;
              const active = icon === name;
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={name}
                  onClick={() => setIcon(name)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-md border transition-colors tap:h-11 tap:w-11',
                    active
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-border/70 text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                </button>
              );
            })}
          </div>
        </FieldGroup>

        <FieldGroup label={t('activities.color')}>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('activities.color')}>
            {ACTIVITY_DOT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={dotClass === c}
                aria-label={t(ACTIVITY_COLOR_NAME_KEY[c] ?? c)}
                onClick={() => setDotClass(c)}
                className="flex h-11 w-11 items-center justify-center rounded-full"
              >
                <span
                  className={cn(
                    'block h-7 w-7 rounded-full ring-offset-2 ring-offset-card transition-shadow',
                    c,
                    dotClass === c && 'ring-2 ring-foreground',
                  )}
                />
              </button>
            ))}
          </div>
        </FieldGroup>

        <SwitchRow
          label={t('activities.usesSets')}
          hint={t('activities.usesSetsHint')}
          checked={usesSets}
          onChange={setUsesSets}
        />
        {!usesSets && (
          <SwitchRow
            label={t('activities.tracksDistance')}
            checked={tracksDistance}
            onChange={setTracksDistance}
          />
        )}

        <div className="flex gap-2 pt-2">
          <Button className="flex-1" disabled={!valid || busy} onClick={() => void onSubmit()}>
            {t('activities.save')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('activities.cancel')}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
