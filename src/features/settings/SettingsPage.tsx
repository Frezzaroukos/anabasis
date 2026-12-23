import { useTranslation } from 'react-i18next';
import {
  Activity,
  BookOpen,
  Database,
  Download,
  FileText,
  HeartPulse,
  HelpCircle,
  Info,
  ListChecks,
  MessageSquare,
  Palette,
  Receipt,
  ShieldCheck,
  Sparkle,
  Sparkles,
  Timer,
  UserRound,
} from 'lucide-react';
import { useAppSettings } from '@/hooks/useAppSettings';
import { useAccount } from '@/lib/api/session';
import { getStoredTheme } from '@/lib/theme';
import { SettingsGroup, SettingsRow } from './components/SettingsList';

/**
 * Hub ρυθμίσεων.
 *
 * Ήταν μία στήλη με εννιά ανομοιόμορφες κάρτες: για να δεις αν υπάρχει
 * ρύθμιση για κάτι, έπρεπε να τη σκρολάρεις ολόκληρη. Τώρα είναι
 * περιεχόμενα — κάθε ομάδα δείχνει τι ρυθμίζεται ΚΑΙ πώς είναι ρυθμισμένο,
 * και το βάθος μπαίνει σε υποσελίδες.
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const account = useAccount();
  const settings = useAppSettings();

  // Το rest timer αφαιρέθηκε (820c2d5) — το «Προπόνηση» summary δείχνει πλέον
  // μόνο τη μονάδα βάρους.
  const unit = settings?.weight_unit;
  const trainingValue = unit ? t(`common.${unit}`) : '';

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold tracking-tight">{t('settings.title')}</h1>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0 space-y-6">
          <SettingsGroup title={t('account.title')}>
            <SettingsRow
              to="/settings/account"
              Icon={UserRound}
              label={account?.email ?? t('account.title')}
            />
          </SettingsGroup>

          <SettingsGroup title={t('settings.hubAppGroup')}>
            <SettingsRow
              to="/settings/appearance"
              Icon={Palette}
              label={t('settings.appearance')}
              value={`${t(`settings.theme_${getStoredTheme()}`)} · ${(
                i18n.resolvedLanguage ?? 'en'
              ).toUpperCase()}`}
            />
            <SettingsRow
              to="/settings/training"
              Icon={Timer}
              label={t('settings.training')}
              value={trainingValue || null}
            />
          </SettingsGroup>

          {/* Η βιβλιοθήκη σου — οθόνες «στήσε το μια φορά», όχι καθημερινής χρήσης. */}
          <SettingsGroup title={t('settings.library')}>
            <SettingsRow to="/exercises" Icon={ListChecks} label={t('exercises.title')} />
            <SettingsRow to="/activities" Icon={Activity} label={t('activities.title')} />
            <SettingsRow to="/skills" Icon={Sparkles} label={t('skills.title')} />
          </SettingsGroup>
        </div>

        <div className="min-w-0 space-y-6">
          <SettingsGroup title={t('settings.hubDataGroup')}>
            <SettingsRow to="/settings/data" Icon={Database} label={t('settings.data')} />
            <SettingsRow to="/import" Icon={Download} label={t('import.title')} />
          </SettingsGroup>

          <SettingsGroup title={t('settings.hubAboutGroup')}>
            <SettingsRow to="/settings/about" Icon={Info} label={t('settings.about')} />
          </SettingsGroup>

          <SettingsGroup title={t('settings.hubHelpGroup')}>
            <SettingsRow to="/guide" Icon={BookOpen} label={t('guide.title')} />
            <SettingsRow to="/help" Icon={HelpCircle} label={t('help.title')} />
            <SettingsRow to="/whats-new" Icon={Sparkle} label={t('changelog.title')} />
            <SettingsRow to="/feedback" Icon={MessageSquare} label={t('feedback.title')} />
          </SettingsGroup>

          <SettingsGroup title={t('settings.hubLegalGroup')}>
            <SettingsRow to="/legal/safety" Icon={HeartPulse} label={t('legal.safety.title')} />
            <SettingsRow to="/legal/privacy" Icon={ShieldCheck} label={t('legal.privacy.title')} />
            <SettingsRow to="/legal/terms" Icon={FileText} label={t('legal.terms.title')} />
            <SettingsRow to="/legal/refund" Icon={Receipt} label={t('legal.refund.title')} />
          </SettingsGroup>
        </div>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        Anabasis · {t('settings.offlineNote')}
      </p>
    </div>
  );
}
