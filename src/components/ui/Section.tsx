import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';

export function Card({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <section
      className={cn('rounded-xl bg-card p-4.5 shadow-elevated', className)}
      {...rest}
    >
      {children}
    </section>
  );
}

export function SectionTitle({
  children,
  action,
  className,
}: {
  children: React.ReactNode;
  /** Στοιχείο στα δεξιά: σύνδεσμος, ποσοστό, μικρό φίλτρο. */
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-3 flex items-baseline justify-between gap-2', className)}>
      <h2 className="min-w-0 font-display text-lg font-bold leading-tight tracking-tight">
        {children}
      </h2>
      {action}
    </div>
  );
}

/** «Όλα»: από μια κάρτα στη σελίδα της. */
export function MoreLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className="-my-3 -mr-1 flex min-h-11 shrink-0 items-center rounded-md pl-2 text-sm font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      <ChevronRight className="h-4 w-4" aria-hidden />
    </Link>
  );
}

/** Ένας αριθμός με την ετικέτα του από πάνω. */
export function Stat({
  label,
  value,
  hint,
  tone = 'default',
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: 'default' | 'up' | 'down';
  className?: string;
}) {
  return (
    <div className={cn('rounded-lg bg-elevated px-3.5 py-3', className)}>
      <div className="text-[13px] leading-tight text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          'mt-1 font-display text-xl font-bold leading-none tabular-nums',
          tone === 'down' && 'text-muted-foreground',
        )}
      >
        {value}
      </div>
      {hint != null && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
