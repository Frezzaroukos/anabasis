import { useId, useState } from 'react';
import { Input } from './input';

/**
 * Ελεύθερο κείμενο με προτάσεις: διαλέγεις μία που υπάρχει ή γράφεις δική σου,
 * και ό,τι γράψεις ισχύει.
 */
export function SuggestInput({
  label,
  value,
  onChange,
  suggestions,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  placeholder?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Ώσπου να γράψεις κάτι φαίνονται όλες: η τιμή που υπάρχει ήδη δεν είναι αναζήτηση.
  const [typed, setTyped] = useState(false);
  const query = typed ? value.trim().toLowerCase() : '';
  const shown = suggestions.filter((s) => s !== value && s.toLowerCase().includes(query));

  return (
    <div className="relative flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="flex-1 text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={(e) => {
          setTyped(true);
          onChange(e.target.value);
        }}
        onFocus={() => {
          setTyped(false);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        placeholder={placeholder}
        autoComplete="off"
      />
      {open && shown.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-y-auto rounded-md border border-border bg-card p-1 shadow-lg">
          {shown.map((s) => (
            <li key={s}>
              <button
                type="button"
                tabIndex={-1}
                // Κρατά την εστίαση στο πεδίο, αλλιώς η λίστα κλείνει πριν από το πάτημα.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(s);
                  setOpen(false);
                }}
                className="block w-full rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent tap:min-h-11"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
