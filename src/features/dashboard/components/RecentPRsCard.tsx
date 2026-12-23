import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trophy } from 'lucide-react';
import { getRecentRecords, listActivities, listAllExercises } from '@/lib/db/queries';
import { useAppSettings } from '@/hooks/useAppSettings';
import { SectionTitle } from '@/components/ui/Section';
import { formatPRValue } from '@/lib/domain/prFormat';
import { PRBodyNote } from '@/components/PRBodyNote';

/**
 * Οι ασκήσεις που έσπασαν ρεκόρ τις τελευταίες 30 ημέρες, μία γραμμή η καθεμία
 * (βλ. domain/prFeed) — όλα τα ρεκόρ ζουν στην Πρόοδο.
 *
 * Κάθε γραμμή είναι ΣΥΝΔΕΣΜΟΣ προς την πρόοδο της άσκησης: ένα PR γεννά
 * αμέσως την ερώτηση «πώς πάω σε αυτή την άσκηση;» και πριν αυτό ήταν
 * αδιέξοδο — έβλεπες το νούμερο και δεν πήγαινες πουθενά.
 */
export function RecentPRsCard() {
  const { t } = useTranslation();
  const settings = useAppSettings();
  const unit = settings?.weight_unit ?? 'kg';
  const recent = useLiveQuery(() => getRecentRecords(4), [], []);
  const exercises = useLiveQuery(() => listAllExercises(), [], []);
  const activities = useLiveQuery(() => listActivities(true), [], []);

  if (recent.length === 0) return null;

  const exerciseNames = new Map(exercises.map((e) => [e.id, e.name]));
  const activityLabels = new Map(activities.map((a) => [a.key, a.label]));

  return (
    <section className="rounded-xl bg-card p-4">
      <SectionTitle
        action={
          <Link to="/progress" className="text-xs text-muted-foreground hover:text-foreground tap:hit-area">
            {t('dashboard.viewAll')} →
          </Link>
        }
      >
        {t('history.recentPRs')}
      </SectionTitle>

      <ul className="divide-y divide-border/60">
        {recent.map(({ record: pr, more }) => {
          const name = pr.exercise_id
            ? (exerciseNames.get(pr.exercise_id) ?? '—')
            : pr.activity_kind
              ? (activityLabels.get(pr.activity_kind) ?? pr.activity_kind)
              : '—';
          // Δείκτης προόδου υπάρχει μόνο για ασκήσεις· τα PR δραστηριότητας
          // (π.χ. μεγαλύτερη απόσταση) δεν έχουν αντίστοιχη σελίδα ακόμα.
          const to = pr.exercise_id ? `/progress?exerciseId=${pr.exercise_id}` : '/history';

          return (
            <li key={pr.id}>
              <Link
                to={to}
                className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 ring-offset-background transition-all duration-150 hover:bg-elevated active:bg-elevated/70 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Trophy className="h-4 w-4 shrink-0 text-[hsl(var(--gold))]" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t(`history.pr.${pr.type}`)}
                    {more > 0 && ` · ${t('history.moreRecords', { count: more })}`}
                  </p>
                  <PRBodyNote pr={pr} unit={unit} />
                </div>
                <p className="font-mono text-sm">
                  {formatPRValue(pr, unit)}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
