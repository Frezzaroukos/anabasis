import { useId, useLayoutEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateButton } from '@/components/ui/date-button';
import { Field, Input } from '@/components/ui/input';
import { Card } from '@/components/ui/Section';
import { getBodyMetric, getLatestBodyweight, localDay, saveBodyMetric } from '@/lib/db/queries';
import type { WeightUnit } from '@/lib/db/types';
import { lengthUnitFor, parseWeightToKg } from '@/lib/units';
import { cn } from '@/lib/utils';
import { MeasurementsForm } from './BodyMeasurements';
import { emptyMeasurements, MEASUREMENT_FIELDS } from './bodyMeasurements';
import { askBodyConsent } from './bodyConsent';
import { formatDisplayWeight, parseDisplayWeight } from './weightEntry';
import { WeightStepper } from './WeightStepper';

/** Η μέτρηση μιας μέρας: μπροστά το βάρος, τα υπόλοιπα ανοιχτά σε όποιον τα κρατά. */
export function LogBody({
  day,
  onDay,
  unit,
  first,
  more,
  className,
}: {
  day: string;
  onDay: (day: string) => void;
  unit: WeightUnit;
  /** Δεν έχει ζυγιστεί ποτέ: εξηγούμε τι κερδίζει. */
  first: boolean;
  /** Έχει ήδη γράψει λίπος, βήματα ή περιμέτρους. */
  more: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const weightLabel = useId();
  const loaded = useLiveQuery(async () => {
    const [row, lastKg] = await Promise.all([getBodyMetric(day), getLatestBodyweight(day)]);
    return { day, row, lastKg };
  }, [day]);

  const [weight, setWeight] = useState('');
  const [suggested, setSuggested] = useState(false);
  const [bodyFat, setBodyFat] = useState('');
  const [steps, setSteps] = useState('');
  const [measurements, setMeasurements] = useState(emptyMeasurements);
  const [justSaved, setJustSaved] = useState(false);

  useLayoutEffect(() => {
    if (!loaded) return;
    const { row, lastKg } = loaded;
    const kg = row?.weight_kg ?? lastKg;
    setWeight(kg != null ? formatDisplayWeight(kg, unit) : '');
    setSuggested(kg != null && row?.weight_kg == null);
    setBodyFat(row?.body_fat_pct?.toString() ?? '');
    setSteps(row?.steps?.toString() ?? '');
    const next = emptyMeasurements();
    for (const { key } of MEASUREMENT_FIELDS) next[key] = row?.[key] ?? null;
    setMeasurements(next);
  }, [loaded, unit]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!(await askBodyConsent())) return;
    const shown = parseDisplayWeight(weight);
    await saveBodyMetric(day, {
      weight_kg: shown != null ? parseWeightToKg(shown, unit) : null,
      body_fat_pct: parseDisplayWeight(bodyFat),
      steps: parseDisplayWeight(steps),
      ...measurements,
    });
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1800);
  };

  // Μια στιγμή ώσπου να διαβαστεί η μέρα: ό,τι γραφόταν πριν από αυτό θα χανόταν.
  if (!loaded) return <Card className={cn('h-64', className)} />;
  return (
    <Card className={className}>
      <form onSubmit={(e) => void save(e)}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold leading-tight tracking-tight">
            {t('body.log')}
          </h2>
          <DateButton value={day} max={localDay()} label={t('body.date')} onChange={onDay} />
        </div>
        {first && <p className="mt-1 text-[15px] text-muted-foreground">{t('body.emptyHint')}</p>}

        <span id={weightLabel} className="sr-only">
          {t('body.weight')} ({unit})
        </span>
        <div className="my-3">
          <WeightStepper
            value={weight}
            unit={unit}
            labelledBy={weightLabel}
            onChange={(next) => {
              setSuggested(false);
              setWeight(next);
            }}
          />
          {suggested && (
            <p className="mt-1 text-center text-sm text-muted-foreground">
              {t('body.prefilledFromLast')}
            </p>
          )}
        </div>

        <details open={more} className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-[15px] font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {t('body.more')}
            <ChevronDown
              className="h-4.5 w-4.5 text-muted-foreground transition-transform group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <div className="space-y-4 pb-3 pt-1">
            <div className="grid grid-cols-2 gap-2.5">
              <Field label={`${t('body.bodyFat')} (%)`}>
                <Input type="number" value={bodyFat} onChange={(e) => setBodyFat(e.target.value)} />
              </Field>
              <Field label={t('body.steps')}>
                <Input type="number" value={steps} onChange={(e) => setSteps(e.target.value)} />
              </Field>
            </div>
            <div>
              <p className="mb-2 text-sm text-muted-foreground">
                {t('body.measurementsHint', { unit: lengthUnitFor(unit) })}
              </p>
              <MeasurementsForm
                key={day}
                values={measurements}
                weightUnit={unit}
                onChange={setMeasurements}
              />
            </div>
          </div>
        </details>

        <Button type="submit" size="lg" className="mt-2 w-full" disabled={loaded?.day !== day}>
          {justSaved && <Check className="h-5 w-5" aria-hidden />}
          {t(justSaved ? 'body.saved' : 'body.save')}
        </Button>
        <span role="status" className="sr-only">
          {justSaved && t('body.saved')}
        </span>
      </form>
    </Card>
  );
}
