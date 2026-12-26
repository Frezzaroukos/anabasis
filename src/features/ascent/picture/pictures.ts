import type { TFunction } from 'i18next';
import { standing, toMeters } from '@/lib/ascent';
import type { Ascent } from '@/lib/db/ascent';
import { formatDay } from '@/lib/format';
import { formatNumber } from '@/lib/number';
import { altitudesOf } from '../route';
import type { Picture } from './draw';

/** Όλα εκτός από το φως, που το διαλέγει ο χρήστης. */
export type Shot = Omit<Picture, 'light'>;

/** Ένα ρεκόρ της προπόνησης, όπως γράφεται και στη σελίδα της. */
export interface ShownRecord {
  exercise: string;
  kind: string;
  value: string;
}

const count = (t: TFunction, workouts: number) =>
  t('ascent.from.workouts', { count: workouts, number: formatNumber(workouts) });

/** Μια μέρα προπόνησης, από το υψόμετρο που είχε τότε. */
export function dayShot(t: TFunction, ascent: Ascent, day: string, record?: ShownRecord): Shot | null {
  const index = ascent.days.findIndex((d) => d.day === day);
  if (index < 0) return null;
  const altitudes = altitudesOf(ascent.points, ascent.days).slice(0, index + 1);
  const altitudeM = altitudes[index]!;
  const gained = toMeters(ascent.days[index]!.points);
  const before = altitudeM - gained;
  const reached = standing(altitudeM).summits.filter((m) => m.heightM > before).at(-1);
  const mountain = reached ?? standing(altitudeM).mountain;
  const name = t(`ascent.mountain.${mountain.key}`);
  const climbed = `+${formatNumber(gained)} m`;
  const place =
    altitudeM > mountain.heightM
      ? t('ascent.above', { mountain: name })
      : t('picture.place', {
          mountain: name,
          altitude: formatNumber(altitudeM),
          height: formatNumber(mountain.heightM),
        });

  const news = () => {
    if (record) {
      return {
        headline: record.value,
        lines: [record.exercise, record.kind],
      };
    }
    if (!reached) return { headline: climbed, lines: [place] };
    return {
      headline: name,
      lines: [t('picture.summit', { height: formatNumber(mountain.heightM) }), climbed],
    };
  };
  return {
    mountain,
    altitudes,
    altitudeM: Math.min(altitudeM, mountain.heightM),
    caption: { day: formatDay(day, 'long'), ...news() },
  };
}

/** Πού στέκεσαι σήμερα. */
export function todayShot(t: TFunction, ascent: Ascent, day: string): Shot {
  const { mountain, remainingM } = standing(ascent.altitudeM);
  const name = t(`ascent.mountain.${mountain.key}`);
  return {
    mountain,
    altitudes: altitudesOf(ascent.points, ascent.days),
    altitudeM: Math.min(ascent.altitudeM, mountain.heightM),
    caption: {
      day: formatDay(day, 'long'),
      headline: `${formatNumber(ascent.altitudeM)} m`,
      lines: [
        remainingM > 0
          ? t('ascent.toSummit', { mountain: name, meters: formatNumber(remainingM) })
          : t('ascent.above', { mountain: name }),
        count(t, ascent.completedWorkouts),
      ],
    },
  };
}
