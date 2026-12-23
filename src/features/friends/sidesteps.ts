/** Ύψος της σκηνής και μέγεθος κάθε προσώπου, σε px. */
export const SCENE = 280;
const FACE = 38;

/**
 * Πόσο πλάι στη διαδρομή στέκεται ο καθένας, ώστε όσοι είναι κοντά να μη σκεπάζουν ο
 * ένας τον άλλο. Μετακινείται μόνο οριζόντια: το ύψος λέει πάντα την αλήθεια.
 */
export function sidesteps(at: readonly { x: number; y: number }[]): number[] {
  const placed: { x: number; y: number }[] = [];
  return at.map(({ x, y }) => {
    for (let i = 0; ; i++) {
      const dx = Math.ceil(i / 2) * (FACE / 2) * (i % 2 === 1 ? 1 : -1);
      if (placed.every((p) => Math.hypot(p.x - x - dx, p.y - y) >= FACE)) {
        placed.push({ x: x + dx, y });
        return dx;
      }
    }
  });
}
