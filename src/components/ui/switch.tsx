import { cn } from '@/lib/utils';

/** Διακόπτης on/off· η περιοχή αφής φτάνει τα 44 px χωρίς να μεγαλώνει το σχήμα. */
export function Switch({
  checked,
  onChange,
  label,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-7 w-12 shrink-0 rounded-full ring-offset-background transition-colors duration-200 before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        checked ? 'bg-primary' : 'bg-muted-foreground/70',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute left-0.5 top-0.5 h-6 w-6 rounded-full shadow-xs transition-transform duration-200 motion-reduce:transition-none',
          // Το accent μπορεί να είναι λευκό ή μαύρο: η τελεία παίρνει το αντίθετό του.
          checked ? 'translate-x-5 bg-primary-foreground' : 'bg-card',
        )}
      />
    </button>
  );
}

/** Μία ρύθμιση on/off: τι κάνει στα αριστερά, ο διακόπτης της στα δεξιά. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  className,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center justify-between gap-4', className)}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}
