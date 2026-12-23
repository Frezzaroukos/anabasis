import { lazy, Suspense, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, Library, Search } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAppSettings } from '@/hooks/useAppSettings';
import { getExerciseSummaries, getPRsByExercise, listAllExercises } from '@/lib/db/queries';
import type { Exercise } from '@/lib/db/types';
import { nameMatches } from '@/lib/domain/exerciseNames';
import { formatRecentDay } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ActivityProgress } from './ActivityProgress';
import { bestOf } from './best';
import { splitExerciseList } from './exerciseList';

// Διαβάζουν όλα τα σετ: περιμένουν τη λίστα, για να μην την καθυστερούν.
const TrainingAnalytics = lazy(() =>
  import('./analytics/TrainingAnalytics').then((m) => ({ default: m.TrainingAnalytics })),
);

/** Κάθε άσκηση με το καλύτερό σου, από την πιο πρόσφατη. Πάτημα = το γράφημά της. */
export function ProgressPage() {
  const { t } = useTranslation();
  const unit = useAppSettings()?.weight_unit ?? 'kg';
  const [params] = useSearchParams();
  const [query, setQuery] = useState('');
  const [untrainedOpen, setUntrainedOpen] = useState(false);

  // Ασκήσεις και ιστορικό μαζί: χωριστά, η λίστα εμφανιζόταν ολόκληρη και μετά πηδούσε.
  const library = useLiveQuery(async () => {
    const [all, summaries, records] = await Promise.all([
      listAllExercises(),
      getExerciseSummaries(),
      getPRsByExercise(),
    ]);
    return { exercises: all.filter((e) => !e.is_archived), summaries, records };
  }, []);

  // Παλιοί σύνδεσμοι: η άσκηση άνοιγε μέσα σε αυτή τη σελίδα.
  const asked = params.get('exerciseId');
  if (asked) return <Navigate to={`/exercises/${asked}`} replace />;

  const matching = library?.exercises.filter((e) => nameMatches(e.name, query.trim())) ?? [];
  const { trained, untrained } = library
    ? splitExerciseList(matching, library.summaries)
    : { trained: [], untrained: [] };
  // Στην αναζήτηση ανοίγει μόνο του, αλλιώς ένα αποτέλεσμα θα έμενε κρυμμένο.
  const showUntrained = untrainedOpen || query.length > 0;

  const row = (e: Exercise) => {
    const last = library?.summaries.get(e.id)?.lastTrainedAt;
    const best = bestOf(library?.records.get(e.id) ?? [], e.is_bodyweight, unit, t);
    return (
      <li key={e.id}>
        <Link
          to={`/exercises/${e.id}`}
          className="flex items-center justify-between gap-4 px-4.5 py-3.5 transition-colors hover:bg-foreground/4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="min-w-0">
            <span className="block truncate font-semibold">{e.name}</span>
            <span className="block text-sm text-muted-foreground">
              {last ? formatRecentDay(last) : t('progress.never')}
            </span>
          </span>
          {best && (
            <span className="shrink-0 font-display text-lg font-bold tabular-nums">{best}</span>
          )}
        </Link>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('progress.title')}
        description={t('progress.hint')}
        action={
          <Button asChild variant="secondary">
            <Link to="/exercises">
              <Library className="h-4.5 w-4.5" aria-hidden />
              {t('progress.library')}
            </Link>
          </Button>
        }
      />

      <section className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            placeholder={t('workout.searchExercises')}
            aria-label={t('workout.searchExercises')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-11"
          />
        </div>
        {library && trained.length > 0 && (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl bg-card shadow-elevated">
            {trained.map(row)}
          </ul>
        )}
        {library && matching.length === 0 && (
          <p className="rounded-2xl bg-card px-4 py-6 text-center text-muted-foreground">
            {t('progress.noMatch')}
          </p>
        )}
        {untrained.length > 0 && (
          <div className="overflow-hidden rounded-2xl bg-card">
            <button
              type="button"
              aria-expanded={showUntrained}
              onClick={() => setUntrainedOpen((open) => !open)}
              className="flex min-h-12 w-full items-center justify-between gap-2 px-4.5 text-left text-[15px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {t('progress.notTrainedSection')} ({untrained.length})
              <ChevronDown
                className={cn('h-4.5 w-4.5 transition-transform', showUntrained && 'rotate-180')}
                aria-hidden
              />
            </button>
            {showUntrained && (
              <ul className="divide-y divide-border/70 border-t border-border/70">
                {untrained.map(row)}
              </ul>
            )}
          </div>
        )}
      </section>

      <ActivityProgress />
      {library && (
        <Suspense fallback={null}>
          <TrainingAnalytics />
        </Suspense>
      )}
    </div>
  );
}
