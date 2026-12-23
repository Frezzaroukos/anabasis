import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { getVolumeTrend } from '@/lib/db/queries';
import { useAppSettings } from '@/hooks/useAppSettings';
import { toDisplayWeight } from '@/lib/units';
import { ProgressRing } from '@/components/ui/ProgressRing';
import { formatNumber } from '@/lib/number';

/**
 * Όγκος αυτής της εβδομάδας σε σχέση με την προηγούμενη.
 *
 * 14 μέρες δεδομένων: οι πρώτες 7 = προηγούμενες 7 ημέρες, οι επόμενες 7 =
 * τελευταίες 7. Είναι ΚΥΛΙΟΜΕΝΟ παράθυρο, όχι ημερολογιακή εβδομάδα — γι' αυτό
 * και τα labels λένε ρητά «last/previous 7 days» (πριν έλεγαν «week» και
 * υπονοούσαν Δευτέρα→Κυριακή). Ο δακτύλιος συγκρίνει με πραγματικό μέγεθος,
 * όχι με εφευρεμένο στόχο — αν θέλεις στόχο, τον ορίζεις εσύ στους Στόχους.
 */
export function WeeklyVolumeCard() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const trend14 = useLiveQuery(() => getVolumeTrend(14), [], []);

  const thisWeekKg = trend14.slice(7).reduce((a, p) => a + p.volume, 0);
  const lastWeekKg = trend14.slice(0, 7).reduce((a, p) => a + p.volume, 0);
  if (thisWeekKg === 0 && lastWeekKg === 0) return null;

  // Ποσοστό: αναλλοίωτο ως προς τη μονάδα — υπολογίζεται πριν τη μετατροπή.
  const change = Math.round((thisWeekKg / lastWeekKg - 1) * 100);

  const total = (kg: number) => formatNumber(Math.round(toDisplayWeight(kg, unit, 'computed')));

  return (
    <div className="rounded-xl bg-card p-4">
      <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t('dashboard.weeklyVolume')}
      </h2>

      <div className="mt-2 flex items-center justify-between gap-4">
        <div>
          <p className="font-mono text-3xl leading-none">
            {total(thisWeekKg)}
            <span className="ml-1.5 font-sans text-xs text-muted-foreground">{unit}</span>
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t('dashboard.vsLastWeek')}: {total(lastWeekKg)} {unit}
          </p>
        </div>
        {lastWeekKg > 0 && (
          <ProgressRing
            value={Math.min(thisWeekKg, lastWeekKg)}
            max={lastWeekKg}
            size={76}
            thickness={7}
            label={change > 999 ? '>999%' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`}
          />
        )}
      </div>
    </div>
  );
}
