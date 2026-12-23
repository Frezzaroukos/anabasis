import { useTranslation } from 'react-i18next';
import { updateSettings } from '@/lib/db/queries';
import { useAppSettings } from '@/hooks/useAppSettings';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Segmented } from '@/components/ui/segmented';
import { SwitchRow } from '@/components/ui/switch';
import { isRestTimerEnabled } from '@/features/workout/restTimer';
import { cn } from '@/lib/utils';
import { SettingsHeader } from '../components/SettingsList';

const REST_PRESETS = [60, 90, 120, 180, 240, 300] as const;

/** Εκεί δεν υπάρχει δόνηση για εφαρμογές web, και ο ήχος ακολουθεί το αθόρυβο. */
const IS_IPHONE = /iPhone/.test(navigator.userAgent);

const fmtRest = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Πώς καταγράφεις: μονάδες βάρους και ανάπαυση ανάμεσα στα σετ. Το χρονόμετρο
 * ανάπαυσης είναι κλειστό από την αρχή (απόφαση owner, 5/9)· οι ρυθμίσεις του
 * φαίνονται μόνο όταν ανοίξει.
 */
export function TrainingSettingsPage() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const restEnabled = isRestTimerEnabled(settings);

  return (
    <div className="space-y-6">
      <SettingsHeader title={t('settings.training')} description={t('settings.trainingDesc')} />

      <Card>
        <SectionTitle>{t('settings.units')}</SectionTitle>
        <Segmented
          label={t('settings.units')}
          value={settings?.weight_unit ?? 'kg'}
          options={[
            { value: 'kg', label: t('common.kg') },
            { value: 'lb', label: t('common.lb') },
          ]}
          onChange={(weight_unit) => void updateSettings({ weight_unit })}
          className="max-w-xs"
        />
      </Card>

      <Card className="space-y-5">
        <SwitchRow
          label={t('settings.restTimerEnabled')}
          hint={t('settings.restTimerEnabledHint')}
          checked={restEnabled}
          onChange={(rest_timer_enabled) => void updateSettings({ rest_timer_enabled })}
        />
        {restEnabled && (
          <>
            <div className="space-y-2" role="group" aria-label={t('settings.restTimer')}>
              <p className="text-sm font-medium">{t('settings.restTimer')}</p>
              <div className="flex flex-wrap gap-2">
                {REST_PRESETS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => void updateSettings({ default_rest_timer_seconds: sec })}
                    aria-pressed={settings?.default_rest_timer_seconds === sec}
                    className={cn(
                      'h-11 min-w-14 rounded-md px-3 font-mono text-sm tabular-nums transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                      settings?.default_rest_timer_seconds === sec
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-elevated hover:bg-accent',
                    )}
                  >
                    {fmtRest(sec)}
                  </button>
                ))}
              </div>
            </div>
            <SwitchRow
              label={t('settings.restAutoStart')}
              hint={t('settings.restAutoStartHint')}
              checked={!!settings?.auto_start_rest_timer}
              onChange={(auto_start_rest_timer) => void updateSettings({ auto_start_rest_timer })}
            />
            <SwitchRow
              label={t('settings.restNotify')}
              hint={t(IS_IPHONE ? 'settings.restNotifyHintIphone' : 'settings.restNotifyHint')}
              checked={!!settings?.notify_rest_timer}
              onChange={(notify_rest_timer) => void updateSettings({ notify_rest_timer })}
            />
          </>
        )}
      </Card>

      <Card>
        <SwitchRow
          label={t('settings.coach.title')}
          hint={t('settings.coach.desc')}
          checked={!!settings?.coach_enabled}
          onChange={(coach_enabled) => void updateSettings({ coach_enabled })}
        />
      </Card>
    </div>
  );
}
