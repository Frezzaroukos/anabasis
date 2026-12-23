import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { afterOverlayCloses } from '@/hooks/useOverlay';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { duplicateWorkoutToDate, localDay } from '@/lib/db/queries';

/**
 * Αντιγραφή μιας ολοκληρωμένης προπόνησης σε άλλη ημερομηνία («ξέχασα να την
 * καταγράψω χθες»). Δημιουργεί πλήρες αντίγραφο με όλα τα σετ, ως ολοκληρωμένη
 * συνεδρία. Μετά την αντιγραφή πλοηγείται στο αντίγραφο ώστε ο χρήστης να το
 * δει/διορθώσει αμέσως.
 */
export function DuplicateWorkoutSheet({
  open,
  onClose,
  workoutId,
  onCopied,
}: {
  open: boolean;
  onClose: () => void;
  workoutId: string;
  onCopied: (newId: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [date, setDate] = useState(localDay());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const copy = async () => {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const newId = await duplicateWorkoutToDate(workoutId, date);
      if (!newId) {
        setError(true);
        return;
      }
      onCopied(newId);
      onClose();
      afterOverlayCloses(() => navigate(`/history/${newId}`, { replace: true }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('history.duplicateTitle')}>
      <div className="space-y-4 px-4 pb-6">
        <p className="text-sm text-muted-foreground">{t('history.duplicateDesc')}</p>
        <Field label={t('history.workoutDate')}>
          <Input
            type="date"
            value={date}
            max={localDay()}
            onChange={(e) => {
              setError(false);
              setDate(e.target.value || date);
            }}
          />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t('history.duplicateExists')}
          </p>
        )}
        <Button className="w-full" disabled={busy} onClick={() => void copy()}>
          {t('history.duplicateAction')}
        </Button>
      </div>
    </BottomSheet>
  );
}
