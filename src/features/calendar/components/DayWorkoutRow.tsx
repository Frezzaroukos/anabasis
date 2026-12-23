import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pencil, Trash2 } from 'lucide-react';
import { db } from '@/lib/db';
import { restoreWorkout, setWorkoutType, softDeleteWorkout, updateWorkoutMeta } from '@/lib/db/queries';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { BottomSheet } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast-context';

/**
 * Μία ολοκληρωμένη προπόνηση στη μέρα: άνοιγμα λεπτομέρειας, μετονομασία
 * και διαγραφή με αναίρεση. Η διαγραφή είναι soft και ξαναϋπολογίζει τα PR
 * (`softDeleteWorkout` / `restoreWorkout`).
 */
export function DayWorkoutRow({
  id,
  title,
  meta,
}: {
  id: string;
  title: string;
  meta: string;
}) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const workout = useLiveQuery(() => (editOpen ? db.workouts.get(id) : undefined), [editOpen, id]);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!editOpen || !workout) return;
    setName(workout.workout_type ?? '');
    setNotes(workout.notes ?? '');
  }, [editOpen, workout]);

  const save = async () => {
    await setWorkoutType(id, name.trim() || null);
    await updateWorkoutMeta(id, { notes: notes.trim() || null });
    setEditOpen(false);
  };

  const remove = async () => {
    setConfirmDelete(false);
    await softDeleteWorkout(id);
    showToast({
      message: t('calendar.workoutDeleted'),
      actionLabel: t('common.undo'),
      onAction: () => {
        void restoreWorkout(id);
      },
      durationMs: 7000,
    });
  };

  return (
    <li className="flex items-center gap-1">
      <Link
        to={`/history/${id}`}
        className="min-w-0 flex-1 rounded-md py-3 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-sm tabular-nums text-muted-foreground">{meta}</span>
      </Link>
      <ActionMenu
        name={title}
        actions={[
          {
            label: t('common.edit'),
            Icon: Pencil,
            onSelect: () => setEditOpen(true),
          },
          {
            label: t('common.delete'),
            Icon: Trash2,
            destructive: true,
            onSelect: () => setConfirmDelete(true),
          },
        ]}
      />

      <BottomSheet open={editOpen} onClose={() => setEditOpen(false)} title={t('calendar.editWorkout', { name: title })}>
        <div className="space-y-4 px-4 pb-4">
          <Field label={t('calendar.workoutName')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('calendar.workoutNotes')}>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <Button onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmDelete}
        title={t('calendar.deleteWorkoutTitle')}
        description={t('calendar.deleteWorkoutDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </li>
  );
}
