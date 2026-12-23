import type { SessionFeel } from '@/lib/db/types';

/** Από το χειρότερο στο καλύτερο. */
export const FEELS: readonly SessionFeel[] = [1, 2, 3, 4, 5];

export const FEEL_FACE: Record<SessionFeel, string> = {
  1: '😩',
  2: '🙁',
  3: '😐',
  4: '🙂',
  5: '💪',
};
