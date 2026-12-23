import { useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { MoreHorizontal } from 'lucide-react';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { cn } from '@/lib/utils';
import { BottomSheet } from './sheet';

export interface MenuAction {
  label: string;
  Icon: ComponentType<{ className?: string }>;
  onSelect: () => void;
  destructive?: boolean;
}

/**
 * Οι δευτερεύουσες ενέργειες μιας γραμμής πίσω από ένα «⋯». Τέσσερα-πέντε
 * εικονίδια στη σειρά άφηναν το όνομα χωρίς χώρο στο κινητό, και κανένα τους δεν
 * έλεγε με λέξεις τι κάνει.
 */
export function ActionMenu({
  name,
  actions,
  className,
}: {
  /** Σε τι αναφέρονται οι ενέργειες: τίτλος του φύλλου και ετικέτα του κουμπιού. */
  name: string;
  actions: MenuAction[];
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('common.actionsFor', { name })}
        onClick={() => setOpen(true)}
        className={cn(
          'flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={name}>
        <ul className="-mt-1 px-2 pb-2">
          {actions.map(({ label, Icon, onSelect, destructive }) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  afterOverlayCloses(onSelect);
                }}
                className={cn(
                  'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-accent active:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  destructive && 'text-destructive',
                )}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </BottomSheet>
    </>
  );
}
