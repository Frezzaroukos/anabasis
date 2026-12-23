import { Annoyed, Frown, Laugh, Meh, Smile, type LucideProps } from 'lucide-react';
import type { SessionFeel } from '@/lib/db/types';

const FACES = { 1: Frown, 2: Annoyed, 3: Meh, 4: Smile, 5: Laugh } as const;

/** Πώς ένιωσες, από το 1 (εξαντλημένος) ως το 5 (δυνατός). */
export function FeelIcon({ feel, ...props }: { feel: SessionFeel } & LucideProps) {
  const Face = FACES[feel];
  return <Face aria-hidden strokeWidth={1.8} {...props} />;
}
