import markSvg from '../../branding/logo-v2/mark.svg?raw';
import { cn } from '@/lib/utils';

const [LETTER, ROUTE] = [...markSvg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);

/**
 * Το σήμα: ένα Α που είναι βουνό, και η διαδρομή του. Το γράμμα παίρνει το χρώμα του
 * κειμένου, η διαδρομή το χρώμα που διάλεξε ο χρήστης. Το ίδιο αρχείο δίνει και τα
 * εικονίδια της εφαρμογής (scripts/gen-brand-assets.mjs).
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('h-6 w-6', className)} role="img" aria-label="Anabasis">
      <g transform="translate(0,64) scale(0.00962406,-0.00962406)">
        <path d={LETTER} fill="currentColor" />
        <path d={ROUTE} fill="hsl(var(--primary))" />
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
