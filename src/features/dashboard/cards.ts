/**
 * Οι κάρτες της αρχικής, κάτω από το βουνό και τη σημερινή προπόνηση.
 *
 * Μία λίστα για την ίδια την αρχική και για τις Ρυθμίσεις. Οι προτιμήσεις του χρήστη
 * αποθηκεύονται ως `[{key, visible}]`. Κλειδί που δεν υπάρχει πια αγνοείται.
 */

export const DASHBOARD_CARD_KEYS = [
  'skillLadder',
  'scheduled',
  'goals',
  'community',
  'prs',
  'recentActivity',
  'insights',
  'heatmap',
  'consistency',
  'volume',
  'skills',
  'body',
] as const;

export type DashboardCardKey = (typeof DASHBOARD_CARD_KEYS)[number];

/** Στατιστικά που τα έχει ήδη η Πρόοδος: εδώ τα βάζει όποιος τα θέλει. */
const HIDDEN_AT_FIRST: readonly DashboardCardKey[] = [
  'insights',
  'heatmap',
  'consistency',
  'volume',
  'skills',
  'body',
];

/** i18n κλειδί για το όνομα κάθε κάρτας στις Ρυθμίσεις. */
export const CARD_LABEL: Record<DashboardCardKey, string> = {
  skillLadder: 'dashboard.skillLadder',
  scheduled: 'dashboard.scheduledToday',
  goals: 'goals.title',
  community: 'friends.cardTitle',
  prs: 'history.recentPRs',
  recentActivity: 'dashboard.recentActivity',
  insights: 'insights.title',
  heatmap: 'dashboard.last91days',
  consistency: 'dashboard.consistency',
  volume: 'dashboard.weeklyVolume',
  skills: 'dashboard.skillsProgress',
  body: 'body.title',
};

/** Κάρτες που στον υπολογιστή πιάνουν όλο το πλάτος. */
export const FULL_WIDTH: readonly DashboardCardKey[] = ['skillLadder', 'consistency'];

export interface CardPref {
  key: string;
  visible: boolean;
}

/** Όλες οι κάρτες, πρώτα με τη σειρά του χρήστη. Όποιον δεν άγγιξε ποτέ, τον βάζουμε εμείς. */
export function resolveCardOrder(
  prefs: readonly CardPref[] | undefined,
): { key: DashboardCardKey; visible: boolean }[] {
  const chosen = new Map<DashboardCardKey, boolean>();
  for (const { key, visible } of prefs ?? []) {
    const known = DASHBOARD_CARD_KEYS.find((k) => k === key);
    if (known && !chosen.has(known)) chosen.set(known, visible);
  }
  for (const key of DASHBOARD_CARD_KEYS) {
    if (!chosen.has(key)) chosen.set(key, !HIDDEN_AT_FIRST.includes(key));
  }
  return [...chosen].map(([key, visible]) => ({ key, visible }));
}
