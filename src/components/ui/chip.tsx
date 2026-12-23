import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Μία επιλογή από λίγες. Η διαλεγμένη είναι σκούρα· το βιολετί μένει για την πρόοδο και
 * για το ένα κουμπί της οθόνης που κάνει κάτι.
 */
export function Chip({
  selected,
  role,
  className,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & { selected: boolean; role?: 'radio' | 'tab' }) {
  return (
    <button
      type="button"
      role={role}
      aria-pressed={role ? undefined : selected}
      aria-checked={role === 'radio' ? selected : undefined}
      aria-selected={role === 'tab' ? selected : undefined}
      className={cn(
        'h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring tap:min-h-11',
        selected
          ? 'bg-foreground text-background'
          : 'bg-foreground/6 text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
        className,
      )}
      {...button}
    />
  );
}
