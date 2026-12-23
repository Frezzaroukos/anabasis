import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ToastContext, type ToastOptions } from './toast-context';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Ένα ελάχιστο toast με ΠΡΟΑΙΡΕΤΙΚΗ ενέργεια («Αναίρεση»).
 *
 * Γιατί υπάρχει: η διαγραφή προπόνησης είναι soft (tombstone) αλλά το UI
 * έφευγε αμέσως μακριά — ο χρήστης δεν είχε τρόπο να αναιρέσει ένα λάθος tap.
 * Εδώ κρατάμε μία μόνο ενεργή ειδοποίηση με σύντομη διάρκεια· όχι ουρά, γιατί
 * δεν υπάρχει σενάριο με πολλαπλές ταυτόχρονες ανακλήσεις στο training flow.
 */
interface ToastState extends ToastOptions {
  id: number;
}

/** `raised`: κάτω υπάρχει και η μπάρα της ανοιχτής προπόνησης. */
export function ToastProvider({ children, raised }: { children: ReactNode; raised?: boolean }) {
  const { t } = useTranslation();
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(0);

  const dismiss = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((opts: ToastOptions) => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++nextId.current;
    setToast({ ...opts, id });
    const duration = opts.durationMs ?? 6000;
    timer.current = setTimeout(() => setToast((cur) => (cur?.id === id ? null : cur)), duration);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const value = useMemo(() => ({ showToast, dismiss }), [showToast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast &&
        createPortal(
          <div
            className={cn(
              'pointer-events-none fixed inset-x-0 z-[80] flex justify-center px-4',
              raised ? 'bottom-[calc(var(--tabs)+5.25rem)]' : 'bottom-[calc(var(--tabs)+2rem)]',
            )}
            role="status"
            aria-live="polite"
          >
            <div className="pointer-events-auto flex w-full max-w-md animate-in items-center gap-3 rounded-xl border border-border/60 bg-elevated py-1.5 pl-4 pr-3 shadow-elevated-lg fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
              <span className="min-w-0 flex-1 py-1.5 text-sm">{toast.message}</span>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    dismiss();
                  }}
                  className="shrink-0 rounded-md px-3 py-1 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring tap:min-h-11"
                >
                  {toast.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={dismiss}
                aria-label={t('common.close')}
                className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring tap:h-11 tap:w-11"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
