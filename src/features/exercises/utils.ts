import type { Exercise, Skill } from '@/lib/db/types';
import { nameKey } from '@/lib/domain/exerciseNames';

/**
 * Χρώμα κουκκίδας ανά κατηγορία. Οι builtin κατηγορίες έχουν δικό τους tone·
 * οποιαδήποτε δική σου κατηγορία («grip», «neck»…) πέφτει στο ίδιο ουδέτερο
 * χρώμα με το «other» — δεν παράγουμε δυναμικά tailwind classes από
 * ελεύθερο string (θα τα έκοβε το JIT purge).
 */
const CATEGORY_DOT_COLORS: Record<string, string> = {
  push: 'bg-category-push',
  pull: 'bg-category-pull',
  legs: 'bg-category-legs',
  core: 'bg-category-core',
  other: 'bg-category-mixed',
};

export function categoryDotClass(category: string): string {
  return CATEGORY_DOT_COLORS[category] ?? 'bg-category-mixed';
}

/* ─────────── Ανίχνευση διπλότυπων ασκήσεων ─────────── */

/**
 * Ομαδοποιεί ασκήσεις που έχουν το ίδιο κανονικοποιημένο όνομα (≥2 μέλη).
 * Επιστρέφει μόνο τα groups με πραγματικό διπλότυπο — οι μοναδικές μένουν έξω.
 * Κρατά σταθερή σειρά: τα groups ταξινομημένα κατά όνομα.
 */
export function groupLikelyDuplicates<T extends { id: string; name: string }>(
  exercises: T[],
): T[][] {
  const buckets = new Map<string, T[]>();
  for (const ex of exercises) {
    const key = nameKey(ex.name);
    if (!key) continue;
    const arr = buckets.get(key) ?? [];
    arr.push(ex);
    buckets.set(key, arr);
  }
  return [...buckets.entries()]
    .filter(([, arr]) => arr.length > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, arr]) => arr);
}

/* ─────────── Οργανωτικό merge: exercises + skills στην ίδια βιβλιοθήκη ─────────── */

/**
 * Οι κατηγορίες skill (`pull/push/core/lower/mixed`) δεν ταυτίζονται λέξη-προς-λέξη
 * με των exercises (`push/pull/legs/core/other`) αλλά περιγράφουν ΤΟ ΙΔΙΟ πράγμα —
 * αυτό το mapping τις ρίχνει στο ίδιο section ώστε π.χ. «Planche» να εμφανίζεται
 * δίπλα σε push ασκήσεις, όχι σε δικό του απομονωμένο section.
 */
const SKILL_TO_EXERCISE_CATEGORY: Record<string, string> = {
  lower: 'legs',
  mixed: 'other',
};

export function normalizeSkillCategory(category: string): string {
  return SKILL_TO_EXERCISE_CATEGORY[category] ?? category;
}

export type LibraryItem =
  | { kind: 'exercise'; exercise: Exercise }
  | { kind: 'skill'; skill: Skill };

export const libraryCategory = (item: LibraryItem): string =>
  item.kind === 'exercise' ? item.exercise.category : normalizeSkillCategory(item.skill.category);

/** Τι δείχνει η βιβλιοθήκη· ισχύει ίδιο για ασκήσεις και skills. */
export const LIBRARY_VIEWS = ['all', 'mine', 'used', 'unused', 'archived'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

export function inLibraryView(
  row: { user_id: string | null; is_archived: boolean },
  view: LibraryView,
  { userId, used }: { userId: string; used: boolean },
): boolean {
  if (view === 'archived' || row.is_archived) return view === 'archived' && row.is_archived;
  if (view === 'mine') return row.user_id === userId;
  if (view === 'used') return used;
  if (view === 'unused') return !used;
  return true;
}

/** Αλφαβητικά, πρόσφατα εκτελεσμένη, περισσότερα σετ. */
export const LIBRARY_SORTS = ['name', 'recent', 'frequency'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export interface LibraryGroup {
  /** `null` = μία ενιαία λίστα, χωρίς επικεφαλίδα. */
  category: string | null;
  items: LibraryItem[];
}

/**
 * Αλφαβητικά η βιβλιοθήκη χωρίζεται ανά κατηγορία. Με σειρά χρήσης γίνεται μία
 * λίστα: το «πιο πρόσφατο πρώτο» δεν έχει νόημα μοιρασμένο σε πέντε ενότητες.
 * Τα skills δεν έχουν σετ, άρα εκεί μένουν στο τέλος.
 */
export function arrangeLibrary(
  items: LibraryItem[],
  sort: LibrarySort,
  summaryOf: (id: string) => { lastTrainedAt: string | null; setCount: number } | undefined,
): LibraryGroup[] {
  const nameOf = (item: LibraryItem) =>
    item.kind === 'exercise' ? item.exercise.name : item.skill.name;
  const weight = (item: LibraryItem): number => {
    const summary = item.kind === 'exercise' ? summaryOf(item.exercise.id) : undefined;
    if (!summary || sort === 'name') return 0;
    return sort === 'recent' ? Date.parse(summary.lastTrainedAt ?? '') || 0 : summary.setCount;
  };
  const sorted = [...items].sort(
    (a, b) => weight(b) - weight(a) || nameOf(a).localeCompare(nameOf(b)),
  );
  if (sort !== 'name') return sorted.length > 0 ? [{ category: null, items: sorted }] : [];

  const groups = new Map<string, LibraryItem[]>();
  for (const item of sorted) {
    const category = libraryCategory(item);
    groups.set(category, [...(groups.get(category) ?? []), item]);
  }
  return [...groups.keys()].sort().map((category) => ({ category, items: groups.get(category)! }));
}
