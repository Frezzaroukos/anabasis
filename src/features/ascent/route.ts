import type { ClimbDay } from '@/lib/db/ascent';
import { toMeters, type MountainKey } from '@/lib/ascent';
import shapes from './shapes.json';

/** Καμβάς της σκηνής· τεντώνεται στο πλάτος της οθόνης. */
export const WIDTH = 1000;
export const HEIGHT = 500;
/** Πόσο ψηλά φτάνει η κορυφή: από πάνω της μένει ουρανός. */
export const SUMMIT = 0.8;

export const layersOf = (key: MountainKey): string[] => shapes[key].layers;

export interface Point {
  x: number;
  y: number;
}

/**
 * Σημείο της διαδρομής στο κλάσμα `t` του ύψους (0 = θάλασσα, 1 = κορυφή). Το ύψος
 * στην εικόνα είναι ανάλογο με τα πραγματικά μέτρα.
 */
export function pointAt(key: MountainKey, t: number): Point {
  const { route } = shapes[key];
  const at = Math.min(1, Math.max(0, t)) * (route.length - 1);
  const i = Math.min(route.length - 2, Math.floor(at));
  const x = route[i]! + (route[i + 1]! - route[i]!) * (at - i);
  return { x, y: HEIGHT * (1 - Math.min(1, Math.max(0, t)) * SUMMIT) };
}

/** Τα υψόμετρα όπου τελειώνει κάθε μέρα, σε μέτρα, από το παλαιότερο. */
export function altitudesOf(totalPoints: number, days: readonly ClimbDay[]): number[] {
  // Ό,τι δεν έχει ημερομηνία (π.χ. σκαλιά από εισαγωγή) μπαίνει κάτω από την πρώτη μέρα.
  let points = totalPoints - days.reduce((sum, d) => sum + d.points, 0);
  return days.map((d) => toMeters((points += d.points)));
}

/** Σκαλοπάτια πάνω στη διαδρομή, από το ένα υψόμετρο στο επόμενο. */
export function stairPath(
  key: MountainKey,
  heightM: number,
  fromM: number,
  altitudes: readonly number[],
): string {
  const start = pointAt(key, fromM / heightM);
  let path = `M${start.x.toFixed(1)} ${start.y.toFixed(1)}`;
  let last = fromM;
  for (const altitude of altitudes) {
    if (altitude <= last) continue;
    const { x, y } = pointAt(key, altitude / heightM);
    path += `H${x.toFixed(1)}V${y.toFixed(1)}`;
    last = altitude;
  }
  return path;
}

export const percent = ({ x, y }: Point) => ({
  left: `${(x / WIDTH) * 100}%`,
  top: `${(y / HEIGHT) * 100}%`,
});
