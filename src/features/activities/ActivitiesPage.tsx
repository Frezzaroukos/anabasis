import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Activity as ActivityGlyph,
  Archive,
  ArrowUpDown,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { MoveButtons, ReorderBar } from '@/components/ui/reorder';
import { moveItem } from '@/lib/utils';
import { reorderActivities, startAdHocWorkout, updateActivity } from '@/lib/db/queries';
import { deleteActivity } from '@/lib/db/activities';
import { useToast } from '@/components/ui/toast-context';
import type { Activity } from '@/lib/db/types';
import { ActivityIcon } from '@/components/activityIcon';
import { useActivities } from './useActivities';
import { ActivityFormSheet } from './components/ActivityFormSheet';

/**
 * Διαχείριση δραστηριοτήτων/αθλημάτων. Τα 8 builtin ζουν εδώ σαν κανονικές
 * εγγραφές — μετονομάζονται/κρύβονται σαν όλα τα άλλα. Καμία σταθερή λίστα.
 */
export function ActivitiesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const active = useActivities(false);
  const all = useActivities(true);
  const archived = all.filter((a) => a.is_archived);

  const [showArchived, setShowArchived] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Activity | null>(null);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (a: Activity) => {
    setEditing(a);
    setFormOpen(true);
  };

  const move = (index: number, delta: -1 | 1) =>
    void reorderActivities(moveItem(active, index, delta).map((a) => a.id));

  const setArchived = async (id: string, archivedNext: boolean) => {
    await updateActivity(id, { is_archived: archivedNext });
  };

  const onDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const result = await deleteActivity(target.id);
    setDeleteTarget(null);
    if (result !== 'deleted') return;
    showToast({
      message: t('activities.deletedToast'),
      actionLabel: t('common.undo'),
      onAction: () => void updateActivity(target.id, { deleted_at: null }),
      durationMs: 7000,
    });
  };

  /**
   * Άμεση έναρξη δραστηριότητας χωρίς πρόγραμμα (τρέξιμο, ποδήλατο, μπάσκετ…).
   * Πριν, το ad-hoc start ήταν πάντα strength — για ένα τρέξιμο έπρεπε να
   * στηθεί πρόγραμμα ή να μπερδευτείς με το ημερολόγιο.
   */
  const onStart = async (a: Activity) => {
    const result = await startAdHocWorkout(a.key, undefined, a.label);
    if (!result) {
      showToast({ message: t('workout.alreadyOpen') });
      return;
    }
    navigate('/workout/active');
  };

  return (
    <div className="space-y-6">
      <header className="flex items-start justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight">{t('activities.title')}</h1>
        <Button size="icon" variant="outline" aria-label={t('activities.new')} onClick={openCreate}>
          <Plus className="h-4 w-4" />
        </Button>
      </header>

      {active.length === 0 ? (
        <EmptyState icon={ActivityGlyph} title={t('activities.empty')} />
      ) : (
        <>
          {reordering && <ReorderBar onDone={() => setReordering(false)} />}
          <ul className="stagger divide-y divide-border/50 overflow-hidden rounded-xl bg-card">
            {active.map((a, index) => (
              <li key={a.id} className="flex min-h-[3.25rem] items-center gap-3 py-1 pl-4 pr-1">
                {/* Το χρώμα ΕΙΝΑΙ η ταυτότητα της δραστηριότητας — ίδιο σημάδι με
                    το ημερολόγιο και τα chips. */}
                <ActivityIcon activity={a} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{a.label}</span>
                {reordering ? (
                  <MoveButtons
                    name={a.label}
                    index={index}
                    count={active.length}
                    onMove={(delta) => move(index, delta)}
                  />
                ) : (
                  <div className="flex shrink-0 items-center">
                    {!a.uses_sets && (
                      <button
                        type="button"
                        onClick={() => void onStart(a)}
                        aria-label={`${t('activities.start')}: ${a.label}`}
                        className="flex h-11 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Play className="h-4 w-4" aria-hidden />
                        <span className="max-[359px]:sr-only">{t('activities.start')}</span>
                      </button>
                    )}
                    <ActionMenu
                      name={a.label}
                      actions={[
                        { label: t('common.edit'), Icon: Pencil, onSelect: () => openEdit(a) },
                        ...(active.length > 1
                          ? [
                              {
                                label: t('common.reorder'),
                                Icon: ArrowUpDown,
                                onSelect: () => setReordering(true),
                              },
                            ]
                          : []),
                        {
                          label: t('activities.archive'),
                          Icon: Archive,
                          onSelect: () => void setArchived(a.id, true),
                        },
                        // Τα builtin είναι κοινά σε όλους· διαγράφονται μόνο τα δικά σου.
                        ...(a.user_id != null
                          ? [
                              {
                                label: t('common.delete'),
                                Icon: Trash2,
                                onSelect: () => setDeleteTarget(a),
                                destructive: true,
                              },
                            ]
                          : []),
                      ]}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {archived.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="flex h-11 items-center px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {showArchived ? t('activities.hideArchived') : t('activities.showArchived')} (
            {archived.length})
          </button>
          {showArchived && (
            <ul className="mt-2 divide-y divide-border/50 overflow-hidden rounded-xl bg-card/50 opacity-70">
              {archived.map((a) => (
                <li
                  key={a.id}
                  className="flex min-h-[3.25rem] items-center gap-3 py-1 pl-4 pr-1"
                >
                  <ActivityIcon activity={a} className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 break-words text-sm font-medium">{a.label}</span>
                  <button
                    type="button"
                    onClick={() => void setArchived(a.id, false)}
                    aria-label={t('activities.unarchive')}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ActivityFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        activity={editing}
      />

      <ConfirmDialog
        open={deleteTarget != null}
        title={t('common.deleteNamed', { name: deleteTarget?.label })}
        description={t('activities.deleteConfirmDesc')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => void onDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
