import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

const LANGUAGES = [
  ['en', 'EN', 'English'],
  ['el', 'ΕΛ', 'Ελληνικά'],
] as const;

export function LanguageSwitch() {
  const { i18n } = useTranslation();
  return (
    <div className="flex" role="group" aria-label="Language / Γλώσσα">
      {LANGUAGES.map(([code, short, name]) => {
        const active = i18n.resolvedLanguage === code;
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-label={`${short}, ${name}`}
            aria-pressed={active}
            onClick={() => void i18n.changeLanguage(code)}
            className={cn(
              'h-11 min-w-10 rounded-md px-2 text-sm font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {short}
          </button>
        );
      })}
    </div>
  );
}
