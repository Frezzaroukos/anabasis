/**
 * Η ανάβαση: ό,τι γράφεις δίνει μέτρα, και με αυτά ανεβαίνεις αληθινά βουνά.
 *
 * Τα ποσά είναι σταθερά και φαίνονται στον χρήστη. Τίποτα δεν δίνεται χωρίς
 * δραστηριότητα: όποιος δεν έχει γράψει προπόνηση είναι στα 0 m.
 */

export interface Activity {
  completedWorkouts: number;
  totalSets: number;
  prCount: number;
  masteredSteps: number;
  masteredSkills: number;
  streakDays: number;
  longestStreakDays: number;
}

/** Σε δέκατα του μέτρου, για να μένει ακέραιο και το μισό μέτρο του σετ. */
export const POINTS = {
  workout: 100,
  set: 5,
  pr: 50,
  skillStep: 40,
} as const;

type Counts = Pick<Activity, 'completedWorkouts' | 'totalSets' | 'prCount' | 'masteredSteps'>;

export function totalPoints(d: Counts): number {
  return (
    d.completedWorkouts * POINTS.workout +
    d.totalSets * POINTS.set +
    d.prCount * POINTS.pr +
    d.masteredSteps * POINTS.skillStep
  );
}

/** Ίδιο με το `altitude_m` του server. */
export const toMeters = (points: number): number => Math.floor(Math.max(0, points) / 10);

// ── Βουνά ───────────────────────────────────────────────────────────────────

export type MountainKey =
  | 'lycabettus'
  | 'vesuvius'
  | 'psiloritis'
  | 'olympus'
  | 'montblanc'
  | 'kilimanjaro'
  | 'aconcagua'
  | 'everest';

export interface Mountain {
  key: MountainKey;
  heightM: number;
}

/**
 * Με τρεις προπονήσεις την εβδομάδα ο Λυκαβηττός θέλει περίπου τρεις εβδομάδες, ο
 * Ψηλορείτης μισό χρόνο και το Έβερεστ δύο χρόνια.
 */
export const MOUNTAINS: readonly Mountain[] = [
  { key: 'lycabettus', heightM: 277 },
  { key: 'vesuvius', heightM: 1281 },
  { key: 'psiloritis', heightM: 2456 },
  { key: 'olympus', heightM: 2918 },
  { key: 'montblanc', heightM: 4806 },
  { key: 'kilimanjaro', heightM: 5895 },
  { key: 'aconcagua', heightM: 6961 },
  { key: 'everest', heightM: 8849 },
];

export interface Standing {
  /** Το βουνό που ανεβαίνεις· μετά το Έβερεστ, το ίδιο το Έβερεστ. */
  mountain: Mountain;
  remainingM: number;
  /** Κορυφές που έχεις φτάσει, από τη χαμηλότερη. */
  summits: Mountain[];
}

export function standing(altitudeM: number): Standing {
  const next = MOUNTAINS.find((m) => m.heightM > altitudeM);
  const mountain = next ?? MOUNTAINS[MOUNTAINS.length - 1]!;
  return {
    mountain,
    remainingM: Math.max(0, mountain.heightM - altitudeM),
    summits: MOUNTAINS.filter((m) => m.heightM <= altitudeM),
  };
}

// ── Σήματα ──────────────────────────────────────────────────────────────────

export interface BadgeDef {
  id: string;
  nameKey: string;
  descKey: string;
  earned: (d: Activity) => boolean;
}

const badge = (id: string, key: string, earned: BadgeDef['earned']): BadgeDef => ({
  id,
  nameKey: `gami.badge.${key}.name`,
  descKey: `gami.badge.${key}.desc`,
  earned,
});

/** Τα ids τα ξέρει και ο server (`KNOWN_BADGES`). */
export const BADGES: BadgeDef[] = [
  badge('first-ascent', 'firstAscent', (d) => d.completedWorkouts >= 1),
  badge('week-streak', 'weekStreak', (d) => d.longestStreakDays >= 7),
  badge('ten-sessions', 'tenSessions', (d) => d.completedWorkouts >= 10),
  badge('record-breaker', 'recordBreaker', (d) => d.prCount >= 10),
  badge('first-skill', 'firstSkill', (d) => d.masteredSkills >= 1),
  badge('century', 'century', (d) => d.completedWorkouts >= 100),
  badge('month-streak', 'monthStreak', (d) => d.longestStreakDays >= 30),
];

export const earnedBadges = (d: Activity): string[] =>
  BADGES.filter((b) => b.earned(d)).map((b) => b.id);
