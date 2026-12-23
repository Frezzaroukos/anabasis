import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search } from 'lucide-react';
import { BottomSheet } from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import { useLiveQuery } from 'dexie-react-hooks';
import { useExercises } from '@/hooks/useExercises';
import { getRecentExerciseIds } from '../recentExercises';
import { queries } from '@/lib/db';
import { groupForPicker, searchExercises } from '@/features/exercises/pickExercises';
import { inferExerciseDefaults } from '@/lib/domain/exerciseDefaults';
import { findByName } from '@/lib/domain/exerciseNames';
import type { Exercise } from '@/lib/db/types';

interface AddExerciseSheetProps {
  open: boolean;
  onClose: () => void;
  onPick: (ex: Exercise) => void;
  excludeIds?: string[];
  /** Προσαρμοσμένος τίτλος (π.χ. «Μετακίνηση σετ σε…»). Default: «Add exercise». */
  title?: string;
}

export function AddExerciseSheet({ open, onClose, onPick, excludeIds = [], title }: AddExerciseSheetProps) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(false);
  const exerciseQuery = useExercises();
  const all = useMemo(() => exerciseQuery ?? [], [exerciseQuery]);
  const loading = exerciseQuery === undefined;

  // «Πρόσφατες»: μόνο όσο η αναζήτηση είναι κενή — 1 tap αντί για πληκτρολόγηση.
  const recentIds = useLiveQuery(() => (open ? getRecentExerciseIds(6) : Promise.resolve<string[]>([])), [open], [] as string[]);
  const recent = useMemo(() => {
    if (q.trim()) return [];
    const byId = new Map(all.map((e) => [e.id, e]));
    return recentIds
      .map((id) => byId.get(id))
      .filter((e): e is Exercise => e != null && !excludeIds.includes(e.id));
  }, [recentIds, all, q, excludeIds]);

  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  const grouped = useMemo(
    () => groupForPicker(searchExercises(all, q).filter((e) => !excludeIds.includes(e.id))),
    [all, q, excludeIds],
  );

  const totalShown = grouped.reduce((acc, g) => acc + g.items.length, 0);

  // Δεν προσφέρουμε «Χρήση <name>» αν υπάρχει ήδη ΑΚΡΙΒΩΣ αυτή η άσκηση —
  // create-on-miss, όχι διπλότυπα. Ελέγχει σε ΟΛΕΣ τις ασκήσεις (όχι μόνο
  // τις φιλτραρισμένες), γιατί μπορεί να είναι ήδη στο workout (excluded).
  const trimmedQuery = q.trim();
  const hasExactMatch = findByName(all, trimmedQuery) !== undefined;
  const canCreate = trimmedQuery !== '' && !hasExactMatch;

  const onCreate = async () => {
    if (!canCreate || creating) return;
    setCreating(true);
    setCreateError(false);
    try {
      const created = await queries.createExercise(inferExerciseDefaults(trimmedQuery));
      onPick(created);
      onClose();
      setQ('');
    } catch {
      setCreateError(true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={title ?? t('workout.addExercise')}>
      <div className="px-4 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('workout.searchOrTypeExercise')}
            className="pl-9"
          />
        </div>
      </div>

      {/* Ελεύθερη καταχώρηση — ο,τιδήποτε έγραψες, όχι μόνο επιλογή από
          κλειδωμένη λίστα. Suggestions φαίνονται από κάτω ΚΑΘΩΣ γράφεις. */}
      {canCreate && (
        <div className="px-4 pb-2">
          <button
            type="button"
            disabled={creating}
            onClick={() => void onCreate()}
            className="flex w-full items-center gap-2 rounded-md border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-left text-sm font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{t('workout.useTyped', { name: trimmedQuery })}</span>
          </button>
        </div>
      )}

      {createError && (
        <p className="px-4 pb-2 text-xs text-destructive" role="alert">
          {t('common.saveError')}
        </p>
      )}

      {loading ? (
        <div className="space-y-1 px-4 pb-4" role="status" aria-label={t('common.loading')}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-11 animate-pulse rounded-md bg-muted/40" aria-hidden />
          ))}
        </div>
      ) : totalShown === 0 && !canCreate ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          {t('workout.noResults')}
        </p>
      ) : (
        <div className="px-2 pb-4">
          {recent.length > 0 && (
            <section className="mb-2" aria-label={t('workout.recent')}>
              <h3 className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('workout.recent')}
              </h3>
              <div className="flex flex-wrap gap-1.5 px-3">
                {recent.map((ex) => (
                  <button
                    key={`recent-${ex.id}`}
                    type="button"
                    onClick={() => {
                      onPick(ex);
                      onClose();
                      setQ('');
                    }}
                    className="min-h-11 max-w-full truncate rounded-full border border-border bg-card px-3 py-2 text-sm transition-colors hover:bg-accent active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {ex.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {grouped.map(({ category, items }) =>
            items.length === 0 ? null : (
              <section key={category} className="mb-2">
                <h3 className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t(`workout.category.${category}`, { defaultValue: category })}
                </h3>
                <ul>
                  {items.map((ex) => (
                    <li key={ex.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onPick(ex);
                          onClose();
                          setQ('');
                        }}
                        className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent active:scale-[0.99] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                      >
                        <span className="flex-1 truncate">{ex.name}</span>
                        {ex.is_bodyweight && (
                          <span className="text-xs uppercase tracking-wide text-muted-foreground">
                            BW
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )}
        </div>
      )}
    </BottomSheet>
  );
}
