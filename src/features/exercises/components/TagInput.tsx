import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';

interface TagInputProps {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  label: string;
}

/** Ελεύθερες ετικέτες (εξοπλισμός): γράφεις και πατάς Enter, άγγιγμα τις αφαιρεί. */
export function TagInput({ value, onChange, placeholder, label }: TagInputProps) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState('');

  const commit = () => {
    const tag = draft.trim();
    if (tag !== '' && !value.includes(tag)) onChange([...value, tag]);
    setDraft('');
  };

  const remove = (tag: string) => onChange(value.filter((other) => other !== tag));

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                onClick={() => remove(tag)}
                aria-label={t('common.remove', { name: tag })}
                className="flex min-h-8 items-center gap-1.5 rounded-full bg-elevated pl-3 pr-2 text-sm transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring tap:min-h-11"
              >
                {tag}
                <X className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
            remove(value[value.length - 1]!);
          }
        }}
        onBlur={commit}
        placeholder={placeholder}
      />
    </div>
  );
}
