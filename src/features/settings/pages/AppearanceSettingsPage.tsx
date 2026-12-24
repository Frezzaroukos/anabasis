import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Monitor, Moon, Sun } from 'lucide-react';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/db/session';
import { updateSettings } from '@/lib/db/queries';
import { Card, SectionTitle } from '@/components/ui/Section';
import { Segmented } from '@/components/ui/segmented';
import { APP } from '@/lib/brandIcon';
import {
  ACCENTS,
  getStoredAccent,
  getStoredCustomAccent,
  getStoredTheme,
  iconUrl,
  lookOf,
  setAccent,
  setCustomAccent,
  setTheme,
  type Theme,
} from '@/lib/theme';
import { SettingsHeader } from '../components/SettingsList';
import { DashboardLayoutSettings } from '../components/DashboardLayoutSettings';

const THEMES = [
  ['light', Sun],
  ['dark', Moon],
  ['auto', Monitor],
] as const;

type Language = 'en' | 'el';
const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'el', label: 'Ελληνικά' },
] as const;

/** Πώς δείχνει το app: θέμα, χρώμα, γλώσσα, τι έχει η Αρχική. */
export function AppearanceSettingsPage() {
  const { t, i18n } = useTranslation();
  const [theme, setThemeState] = useState<Theme>(getStoredTheme());
  const [accent, setAccentState] = useState<string>(getStoredAccent());
  const [customHex, setCustomHex] = useState<string | null>(getStoredCustomAccent());

  const onLangChange = (lang: Language) => {
    void i18n.changeLanguage(lang);
    void db.users.update(getCurrentUserId(), {
      language: lang,
      updated_at: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-6">
      <SettingsHeader title={t('settings.appearance')} description={t('settings.appearanceDesc')} />

      <Card>
        <SectionTitle>{t('settings.theme')}</SectionTitle>
        <Segmented
          label={t('settings.theme')}
          value={theme}
          options={THEMES.map(([value, Icon]) => ({ value, label: t(`settings.theme_${value}`), Icon }))}
          onChange={(next) => {
            setTheme(next);
            setThemeState(next);
            void updateSettings({ theme: next });
          }}
          className="max-w-md"
        />

        {/* Accent — το κύριο χρώμα του app. Το χρυσό των ρεκόρ μένει σταθερό. */}
        <SectionTitle className="mt-6">{t('settings.accent')}</SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          {ACCENTS.map((a) => (
            <button
              key={a.key}
              onClick={() => {
                setAccent(a.key);
                setAccentState(a.key);
              }}
              aria-label={a.label}
              aria-pressed={accent === a.key}
              title={a.label}
              className={`h-10 w-10 rounded-full border-2 transition-transform active:scale-90 tap:min-h-11 tap:min-w-11 ${
                accent === a.key ? 'border-foreground scale-110' : 'border-transparent'
              }`}
              style={{ background: a.swatch }}
            />
          ))}
          {/* Custom: native color picker — ό,τι χρώμα θέλει ο χρήστης. */}
          <label
            title={t('settings.customAccent')}
            className={`relative h-10 w-10 cursor-pointer overflow-hidden rounded-full border-2 transition-transform active:scale-90 tap:min-h-11 tap:min-w-11 ${
              accent === 'custom' ? 'border-foreground scale-110' : 'border-transparent'
            }`}
            style={{
              background:
                customHex ??
                'conic-gradient(from 0deg,#ff0000,#ff9900,#ffee00,#33dd00,#0099ff,#6633ff,#ff0099,#ff0000)',
            }}
          >
            <input
              type="color"
              value={customHex ?? '#888888'}
              onChange={(e) => {
                if (setCustomAccent(e.target.value)) {
                  setCustomHex(e.target.value);
                  setAccentState('custom');
                }
              }}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label={t('settings.customAccent')}
            />
            {accent !== 'custom' && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 flex items-center justify-center text-lg font-semibold text-white mix-blend-difference"
              >
                +
              </span>
            )}
          </label>
        </div>

        <p className="mt-5 flex items-center gap-3 text-sm text-muted-foreground">
          <img src={iconUrl(APP, lookOf(theme, accent))} alt="" className="h-14 w-14 shrink-0" />
          {t('settings.iconFollows')}
        </p>
      </Card>

      <Card>
        <SectionTitle>{t('settings.language')}</SectionTitle>
        <Segmented
          label={t('settings.language')}
          value={i18n.resolvedLanguage as Language}
          options={LANGUAGES}
          onChange={onLangChange}
          className="max-w-md"
        />
      </Card>

      <DashboardLayoutSettings />
    </div>
  );
}
