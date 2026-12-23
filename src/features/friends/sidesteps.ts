/** Ύψος της σκηνής και μέγεθος κάθε προσώπου, σε px. */
export const SCENE = 280;
const FACE = 38;
const STEP = FACE / 2;
/** Το πιο κοντά που πάει το κέντρο ενός προσώπου στην άκρη της εικόνας. */
const EDGE = STEP + 6;

/**
 * Πόσο πλάι στη διαδρομή στέκεται ο καθένας, ώστε όσοι είναι κοντά να μη σκεπάζουν ο
 * ένας τον άλλο και να μένουν μέσα στην εικόνα. Μετακινείται μόνο οριζόντια: το ύψος
 * λέει πάντα την αλήθεια.
 */
export function sidesteps(at: readonly { x: number; y: number }[], width: number): number[] {
  const placed: { x: number; y: number }[] = [];
  return at.map(({ x, y }) => {
    const start = Math.min(width - EDGE, Math.max(EDGE, x));
    const free = (px: number) =>
      px >= EDGE &&
      px <= width - EDGE &&
      placed.every((p) => Math.hypot(p.x - px, p.y - y) >= FACE);
    let spot = start;
    // Δεξιά κι αριστερά, όλο και πιο μακριά. Αν δεν χωρά πουθενά, σκεπάζει κάποιον.
    for (let i = 1; !free(spot); i++) {
      const away = Math.ceil(i / 2) * STEP;
      if (away > width) {
        spot = start;
        break;
      }
      spot = start + (i % 2 === 1 ? away : -away);
    }
    placed.push({ x: spot, y });
    return spot - x;
  });
}
