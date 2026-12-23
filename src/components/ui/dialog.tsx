import * as React from 'react';
import { createPortal } from 'react-dom';
import { Button } from './button';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useOverlay } from '@/hooks/useOverlay';
import { usePresence } from '@/hooks/usePresence';
import { useTranslation } from 'react-i18next';

interface ConfirmDialogProps {
  open: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Πεδίο που συμπληρώνεται πριν από την επιβεβαίωση. */
  children?: React.ReactNode;
  confirmLabel: React.ReactNode;
  cancelLabel: React.ReactNode;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const panelRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const { mounted, closing } = usePresence(open);
  useFocusTrap(panelRef, open && mounted);
  useOverlay(open, onCancel);

  // Όσο σβήνει, κρατά ό,τι έγραφε: ο γονιός έχει ήδη ξεχάσει για ποιο πράγμα ρωτούσε.
  const [shown, setShown] = React.useState({ title, description });
  if (open && (shown.title !== title || shown.description !== description)) {
    setShown({ title, description });
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={onCancel}
        className={`absolute inset-0 bg-black/45 ${
          closing
            ? 'animate-out fade-out-0 duration-200 motion-reduce:animate-none'
            : 'animate-in fade-in duration-200 motion-reduce:animate-none'
        }`}
      />
      {/* bg-elevated: το dialog είναι το πιο «ψηλό» επίπεδο — βάθος, όχι
          περίγραμμα, αλλά ένα hairline border/60 το κόβει καθαρά πάνω από το
          θολωμένο backdrop (κανόνας 3 του brief). */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative z-10 w-full max-w-sm rounded-xl border border-border/60 bg-background p-5 shadow-elevated-lg [--field:var(--card)] duration-200 focus:outline-hidden ${
          closing
            ? 'animate-out fade-out-0 zoom-out-95 motion-reduce:animate-none'
            : 'animate-in fade-in zoom-in-95 motion-reduce:animate-none'
        }`}
      >
        <p id={titleId} className="break-words font-display text-xl font-bold leading-tight">
          {shown.title}
        </p>
        {shown.description != null && (
          <p className="mt-2 text-sm text-muted-foreground">{shown.description}</p>
        )}
        {children != null && <div className="mt-4">{children}</div>}
        {/* Όταν δεν χωρούν δίπλα δίπλα, το κύριο κουμπί είναι πάνω και πιάνουν όλο το πλάτος. */}
        <div className="mt-5 flex flex-wrap-reverse justify-end gap-2 max-sm:[&>button]:flex-auto">
          <Button variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
