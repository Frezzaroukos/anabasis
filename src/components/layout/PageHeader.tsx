import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { hubWithPage } from './navItems';

/**
 * Τίτλος σελίδας. Στο κινητό τον τίτλο μιας κύριας σελίδας τον γράφουν ήδη τα tabs
 * από πάνω, οπότε εδώ μένει μόνο για αναγνώστες οθόνης.
 */
export function PageHeader({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const inTabs = hubWithPage(useLocation().pathname) !== undefined;
  const heading = (
    <h1
      className={cn(
        'font-display text-[1.75rem] font-bold leading-tight tracking-tight',
        inTabs && 'max-md:sr-only',
      )}
    >
      {title}
    </h1>
  );
  // Σκέτος τίτλος: στο κινητό δεν αφήνει ούτε κενό.
  if (!description && !action && !className) return heading;
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0 flex-1 basis-48">
        {heading}
        {description && (
          <p className={cn('text-[15px] text-muted-foreground', inTabs ? 'md:mt-1' : 'mt-1')}>
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </header>
  );
}
