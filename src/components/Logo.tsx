import markSvg from '../../branding/logo-v2/mark.svg?raw';
import { MARK_TRANSFORM, readMark } from '@/lib/brandIcon';
import { cn } from '@/lib/utils';

const { letter, route } = readMark(markSvg);

/**
 * Το σήμα: ένα Α που είναι βουνό, και η διαδρομή του. Το γράμμα παίρνει το χρώμα του
 * κειμένου, η διαδρομή το χρώμα που διάλεξε ο χρήστης. Το ίδιο αρχείο δίνει και τα
 * εικονίδια της εφαρμογής (scripts/gen-brand-assets.mjs).
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('h-6 w-6', className)} role="img" aria-label="Anabasis">
      <g transform={MARK_TRANSFORM}>
        <path d={letter} fill="currentColor" />
        <path d={route} fill="hsl(var(--route))" />
      </g>
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <Logo />
      <span className="font-display text-base font-semibold">Anabasis</span>
    </span>
  );
}
