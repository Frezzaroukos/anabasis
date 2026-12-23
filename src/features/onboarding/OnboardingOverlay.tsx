import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AscentPanel } from '@/components/AscentPanel';
import { Wordmark } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { createProgramFromTemplate, updateSettings } from '@/lib/db/queries';
import type { WeightUnit } from '@/lib/db/types';
import { setOnboarded } from '@/lib/onboarding';
import { PROGRAM_TEMPLATES } from '@/lib/programTemplates';
import { setSafetyAck } from '@/lib/safety';
import { cn } from '@/lib/utils';

const STARTERS = ['calisthenics-foundations', 'upper-lower', 'full-body-5x5']
  .map((id) => PROGRAM_TEMPLATES.find((template) => template.id === id))
  .filter((template) => template != null);

/**
 * Το πρώτο στήσιμο ενός νέου λογαριασμού, σε μία οθόνη: μονάδα βάρους, πρόγραμμα
 * για αρχή και η σημείωση ασφάλειας. Όλα αλλάζουν αργότερα.
 */
export function OnboardingOverlay({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [starterId, setStarterId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(containerRef, true);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const start = async () => {
    setBusy(true);
    const starter = STARTERS.find((template) => template.id === starterId);
    try {
      await updateSettings({ weight_unit: unit });
      if (starter) {
        await createProgramFromTemplate({ name: t(starter.nameKey), exercises: starter.exercises });
      }
    } catch (err) {
      // Και τα δύο αλλάζουν από μέσα· δεν κρατάμε κάποιον έξω γι' αυτό.
      console.warn('[onboarding]', err);
    }
    setOnboarded();
    setSafetyAck();
    onDone();
  };

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="safe-top safe-bottom fixed inset-0 z-[100] grid overflow-y-auto overscroll-contain bg-background focus:outline-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]"
    >
      <div className="mx-auto flex w-full max-w-lg flex-col justify-center gap-8 px-5 py-8 sm:px-8">
        <Wordmark />
        <h1
          id="onboarding-title"
          className="font-display text-4xl font-semibold leading-[1.05] tracking-tight"
        >
          {t('onboarding.title')}
        </h1>

        <fieldset>
          <legend className="text-sm font-semibold">{t('onboarding.unit')}</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(['kg', 'lb'] as const).map((value) => (
              <Choice key={value} selected={unit === value} onSelect={() => setUnit(value)}>
                <span className="font-mono text-lg font-semibold">{t(`common.${value}`)}</span>
              </Choice>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold">{t('onboarding.starter')}</legend>
          <div className="mt-2 grid grid-cols-1 gap-2">
            <Choice selected={starterId === null} onSelect={() => setStarterId(null)}>
              <span className="font-semibold">{t('onboarding.blank')}</span>
              <span className="text-sm text-muted-foreground">{t('onboarding.blankDesc')}</span>
            </Choice>
            {STARTERS.map((template) => (
              <Choice
                key={template.id}
                selected={starterId === template.id}
                onSelect={() => setStarterId(template.id)}
              >
                <span className="font-semibold">{t(template.nameKey)}</span>
                <span className="text-sm text-muted-foreground">{t(template.descriptionKey)}</span>
              </Choice>
            ))}
          </div>
        </fieldset>

        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            <Trans
              i18nKey="onboarding.safety"
              components={{
                safety: (
                  <Link to="/legal/safety" target="_blank" className="underline underline-offset-2" />
                ),
              }}
            />
          </p>
          <Button size="lg" className="w-full" loading={busy} onClick={() => void start()}>
            {t('onboarding.start')}
          </Button>
        </div>
      </div>
      <AscentPanel />
    </div>
  );
}

function Choice({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'flex min-h-14 flex-col items-start justify-center rounded-xl bg-card px-4 py-2.5 text-left ring-1 transition-shadow focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        selected ? 'ring-2 ring-primary' : 'ring-border hover:ring-foreground/25',
      )}
    >
      {children}
    </button>
  );
}
