/** Σύγκριση ονομάτων ασκήσεων, όπως κι αν γράφτηκαν. Χωρίς βάση, χωρίς React. */

/** Κανονικοποίηση για σύγκριση: πεζά, χωρίς τόνους (Ελληνικά/Λατινικά), χωρίς σημεία στίξης. */
export function normalizeExerciseText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[._/\\–—-]+/g, ' ')
    .replace(/[^a-z0-9\u0370-\u03ff\u1f00-\u1fff\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const IRREGULAR: Record<string, string> = {
  calves: 'calf',
  crunches: 'crunch',
  flies: 'fly',
  flyes: 'fly',
  flys: 'fly',
  presses: 'press',
};

function singular(word: string): string {
  const known = IRREGULAR[word];
  if (known) return known;
  return word.length >= 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/** Οι λέξεις ενός ονόματος στον ενικό: «Pull-ups» → pull, up. */
export function nameWords(name: string): string[] {
  return normalizeExerciseText(name).split(' ').filter(Boolean).map(singular);
}

/** Ίδιο κλειδί για «Pull-ups», «pull up» και «Pullups». */
export function nameKey(name: string): string {
  return nameWords(name).join('');
}

/**
 * Η άσκηση με αυτό το όνομα, όπως κι αν γράφτηκε: ίδιες λέξεις, σε ενικό ή
 * πληθυντικό, με όποια σειρά («Bench Press (Dumbbell)» = «Dumbbell Bench Press»).
 * Αν υπάρχει και έτοιμη και δική σου, κερδίζει η δική σου: εκεί είναι το ιστορικό.
 */
export function findByName<T extends { name: string; user_id: string | null }>(
  exercises: T[],
  name: string,
): T | undefined {
  const words = nameWords(name);
  if (words.length === 0) return undefined;
  const key = words.join('');
  const sorted = [...words].sort().join(' ');
  const ownFirst = [
    ...exercises.filter((e) => e.user_id !== null),
    ...exercises.filter((e) => e.user_id === null),
  ];
  return (
    ownFirst.find((e) => nameKey(e.name) === key) ??
    ownFirst.find((e) => nameWords(e.name).sort().join(' ') === sorted)
  );
}

/**
 * Ταιριάζει όσο πληκτρολογείς, όπως κι αν το γράφεις: το «pullup» και το «up pull»
 * βρίσκουν το «Pull-ups», το «ωμων» το «Πιέσεις ώμων».
 */
export function nameMatches(name: string, query: string): boolean {
  const wanted = normalizeExerciseText(query).split(' ').filter(Boolean);
  if (wanted.length === 0) return true;
  const words = normalizeExerciseText(name).split(' ');
  return (
    words.join('').includes(wanted.join('')) ||
    wanted.every((part) => words.some((word) => word.startsWith(part)))
  );
}
