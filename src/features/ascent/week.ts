import { mondayOf } from '@/features/dashboard/components/weekMath';
import type { ClimbDay } from '@/lib/db/ascent';
import { localDay } from '@/lib/db/queries';

export interface WeekDay {
  date: Date;
  key: string;
  points: number;
}

/** Δευτέρα ως Κυριακή αυτής της εβδομάδας, με ό,τι ανέβηκες κάθε μέρα. */
export function weekOf(now: Date, days: readonly ClimbDay[]): WeekDay[] {
  const monday = mondayOf(now);
  const points = new Map(days.map((d) => [d.day, d.points]));
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + i);
    const key = localDay(date);
    return { date, key, points: points.get(key) ?? 0 };
  });
}
