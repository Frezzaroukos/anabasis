import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

/**
 * Οι αριθμοί γράφονται σε πεδίο κειμένου με αριθμητικό πληκτρολόγιο. Το
 * `type="number"` πετά την υποδιαστολή που δεν ταιριάζει στη γλώσσα του browser:
 * το «82,5» γινόταν 825 και περνούσε για σωστό βάρος.
 */
function readNumber(event: React.ChangeEvent<HTMLInputElement>) {
  const field = event.target;
  const cleaned = field.value.replace(',', '.').replace(/[^\d.]/g, '');
  if (cleaned === field.value) return;
  const caret = field.selectionStart;
  field.value = cleaned;
  field.setSelectionRange(caret, caret);
}

/**
 * Η κοινή όψη κάθε πεδίου. Σε οθόνη αφής τα γράμματα είναι 16px, γιατί με
 * μικρότερα το iOS ζουμάρει τη σελίδα σε κάθε άγγιγμα, και το ύψος 44px.
 */
const FIELD = cn(
  'w-full min-w-0 rounded-md border border-input bg-elevated px-3 py-2 text-sm text-foreground tap:text-base',
  'transition-colors duration-150 placeholder:text-muted-foreground hover:border-foreground/25',
  'focus-visible:border-ring focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40',
  'aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive/40',
  'disabled:cursor-not-allowed disabled:opacity-50',
);

/** Η οδηγία ή το λάθος κάτω από ένα πεδίο, για να το ακούει όποιος δεν βλέπει την οθόνη. */
const FieldNote = React.createContext<{ id?: string; invalid?: boolean }>({});

function useFieldNote() {
  const { id, invalid } = React.useContext(FieldNote);
  return { 'aria-describedby': id, 'aria-invalid': invalid };
}

const isClock = (type?: string) => type === 'date' || type === 'time';

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, inputMode, onChange, ...props }, ref) => (
    <input
      ref={ref}
      type={type === 'number' ? 'text' : type}
      inputMode={inputMode ?? (type === 'number' ? 'decimal' : undefined)}
      onChange={(event) => {
        if (type === 'number') readNumber(event);
        onChange?.(event);
      }}
      {...useFieldNote()}
      className={cn(
        FIELD,
        'flex h-10 tap:min-h-11',
        // Χωρίς appearance-none το iOS αγνοεί το πλάτος στις ημερομηνίες.
        isClock(type) && 'appearance-none font-mono tabular-nums',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    {...useFieldNote()}
    className={cn(FIELD, 'select-chevron h-10 truncate pr-8 tap:min-h-11', className)}
    {...props}
  />
));
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    {...useFieldNote()}
    className={cn(FIELD, 'resize-y leading-relaxed', className)}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

interface FieldGroupProps {
  label: string;
  children: React.ReactNode;
  className?: string;
}

interface FieldProps extends FieldGroupProps {
  hint?: React.ReactNode;
  /** Όσο υπάρχει, παίρνει τη θέση της οδηγίας και το πεδίο κοκκινίζει. */
  error?: React.ReactNode;
}

/**
 * Ένα πεδίο με την ετικέτα του από πάνω και την οδηγία του από κάτω. Σε πλέγμα
 * η ετικέτα παίρνει τον χώρο που περισσεύει, ώστε τα πεδία να ευθυγραμμίζονται
 * όταν η διπλανή πιάνει δύο γραμμές.
 */
export function Field({ label, children, className, hint, error }: FieldProps) {
  const id = React.useId();
  const note = error || hint;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label className="flex flex-1 flex-col gap-1.5">
        <span className="flex-1 text-sm font-medium">{label}</span>
        <FieldNote.Provider value={{ id: note ? id : undefined, invalid: error ? true : undefined }}>
          {children}
        </FieldNote.Provider>
      </label>
      {note && (
        <p
          id={id}
          role={error ? 'alert' : undefined}
          className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')}
        >
          {note}
        </p>
      )}
    </div>
  );
}

/** Ίδια ετικέτα πάνω από κάτι που δεν είναι ένα μόνο πεδίο: κουμπιά επιλογής, λίστα. */
export function FieldGroup({ label, children, className }: FieldGroupProps) {
  return (
    <div role="group" aria-label={label} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <p className="text-sm font-medium" aria-hidden>
        {label}
      </p>
      {children}
    </div>
  );
}
