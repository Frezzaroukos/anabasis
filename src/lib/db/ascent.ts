import { toMeters, totalPoints, type Activity } from '../ascent';
import { LATE_PR_TYPES } from '../domain/pr';
import { xpPRs } from '../domain/prBaseline';
import { isWorkingSet } from '../domain/setFilters';
import {
  getAllSkillProgress,
  getSkillStepStats,
  getTrainingInsights,
  listCompletedWorkouts,
  localDay,
} from './queries';
import { recordKey } from './recordDedupe';
import { db } from './schema';
import { getCurrentUserId } from './session';

/** Τα μέτρα μιας μέρας, στην ώρα του χρήστη. */
export interface ClimbDay {
  day: string;
  points: number;
}

export interface Ascent extends Activity {
  points: number;
  altitudeM: number;
  /** Οι μέρες που ανέβηκες, από την παλαιότερη. Κάθε μία είναι ένα σκαλί. */
  days: ClimbDay[];
  /** Μέτρα (σε δέκατα) των τελευταίων 7 ημερών, με τη σημερινή. */
  weekPoints: number;
}

/** Ό,τι χρειάζεται η ανάβαση, από τα δεδομένα της συσκευής. */
export async function getAscent(): Promise<Ascent> {
  const uid = getCurrentUserId();
  const [workouts, records, insights, stepStats, progress, completions] = await Promise.all([
    listCompletedWorkouts(),
    db.personal_records.where('user_id').equals(uid).toArray(),
    getTrainingInsights(30),
    getSkillStepStats(),
    getAllSkillProgress(),
    db.user_skill_step_completions.where('user_id').equals(uid).toArray(),
  ]);
  const dayOf = new Map(workouts.map((w) => [w.id, localDay(new Date(w.started_at))]));
  // Τα σετ δεν έχουν δικό τους χρήστη: μετράνε μόνο όσα ανήκουν σε δική του προπόνηση.
  const sets = (await db.sets.where('workout_id').anyOf([...dayOf.keys()]).toArray()).filter(
    isWorkingSet,
  );
  // Ώσπου δύο συσκευές να συμφωνήσουν ποια γραμμή μένει (recordDedupe), το ίδιο ρεκόρ
  // υπάρχει δύο φορές· το βουνό δεν ανεβοκατεβαίνει γι' αυτό.
  const live = records.filter((r) => r.deleted_at == null);
  const prs = xpPRs([...new Map(live.map((r) => [recordKey(r), r])).values()], LATE_PR_TYPES);

  const activity: Activity = {
    completedWorkouts: workouts.length,
    totalSets: sets.length,
    prCount: prs.length,
    masteredSteps: [...stepStats.values()].reduce((sum, s) => sum + s.done, 0),
    masteredSkills: [...progress.values()].filter((p) => p.status === 'mastered').length,
    streakDays: insights.streakDays,
    longestStreakDays: insights.longestStreakDays,
  };
  const points = totalPoints(activity);

  const byDay = new Map<string, number>();
  const add = (day: string | undefined, counts: Partial<Activity>) => {
    if (!day) return;
    const none = { completedWorkouts: 0, totalSets: 0, prCount: 0, masteredSteps: 0 };
    byDay.set(day, (byDay.get(day) ?? 0) + totalPoints({ ...none, ...counts }));
  };
  for (const w of workouts) add(dayOf.get(w.id), { completedWorkouts: 1 });
  for (const s of sets) add(dayOf.get(s.workout_id), { totalSets: 1 });
  for (const r of prs) add(localDay(new Date(r.achieved_at)), { prCount: 1 });
  // Ένα σκαλί που χάθηκε και ξανακερδήθηκε μετρά μία φορά, την πρώτη.
  const cleared = new Map<string, string>();
  for (const c of completions) {
    const seen = cleared.get(c.skill_step_id);
    if (c.deleted_at == null && (!seen || c.achieved_at < seen)) {
      cleared.set(c.skill_step_id, c.achieved_at);
    }
  }
  for (const at of cleared.values()) add(localDay(new Date(at)), { masteredSteps: 1 });

  const days = [...byDay]
    .map(([day, dayPoints]) => ({ day, points: dayPoints }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - 6);
  const from = localDay(weekStart);
  const week = days.filter((d) => d.day >= from).reduce((sum, d) => sum + d.points, 0);
  return { ...activity, points, altitudeM: toMeters(points), days, weekPoints: Math.min(week, points) };
}
