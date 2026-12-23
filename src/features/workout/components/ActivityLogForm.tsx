import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { FeelPicker } from '@/components/FeelPicker';
import { Field, FieldGroup, Input, Textarea } from '@/components/ui/input';
import { parseDistanceKm } from '@/features/activities/distance';
import { formatDurationInput, parseDurationInput } from '@/features/activities/duration';
import { clearStopwatch, setStopwatch, useManualStopwatch } from '@/hooks/useManualStopwatch';
import { formatHMS, useSessionTimer } from '@/hooks/useSessionTimer';
import {
  getActivity,
  localDay,
  setWorkoutDuration,
  updateWorkoutDistance,
  updateWorkoutMeta,
} from '@/lib/db/queries';
import type { Workout } from '@/lib/db/types';
import { isStillTraining } from '@/lib/domain/workoutSession';
import { formatPaceMinPerKm, isDistanceTrackedActivity } from '../utils';

/** Κάτω από τόσο, η φόρμα είναι απλώς ανοιχτή· δεν έγινε προπόνηση μέσα σε αυτό. */
const MIN_OPEN_SECONDS = 5 * 60;

/** Καταγραφή χωρίς σετ (τρέξιμο, μπάσκετ, κολύμπι): απόσταση, διάρκεια, αίσθηση, σημειώσεις. */
export function ActivityLogForm({ workout }: { workout: Workout }) {
  const { t } = useTranslation();
  const activity = useLiveQuery(() => getActivity(workout.activity_kind), [workout.activity_kind]);
  const stopwatch = useManualStopwatch(workout.id);
  const openFor = useSessionTimer(workout.started_at);

  const savedDistance = workout.distance_km != null ? String(workout.distance_km) : '';
  const savedDuration =
    workout.duration_seconds != null ? formatDurationInput(workout.duration_seconds) : '';
  const savedNotes = workout.notes ?? '';
  const [distance, setDistance] = useState(savedDistance);
  const [distanceError, setDistanceError] = useState(false);
  const [duration, setDuration] = useState(savedDuration);
  const [durationError, setDurationError] = useState(false);
  const [notes, setNotes] = useState(savedNotes);
  // Ένα πεδίο τη φορά: όταν σώζεται η απόσταση, οι μισογραμμένες σημειώσεις μένουν.
  useEffect(() => setDistance(savedDistance), [savedDistance]);
  useEffect(() => setDuration(savedDuration), [savedDuration]);
  useEffect(() => setNotes(savedNotes), [savedNotes]);

  const showDistance = isDistanceTrackedActivity(activity, workout.activity_kind);
  const { value: km } = parseDistanceKm(distance);
  const seconds = parseDurationInput(duration) ?? stopwatch.seconds;
  const pace = km != null && !distanceError ? formatPaceMinPerKm(seconds, km) : null;
  // Άνοιξε το τρέξιμο, έφυγε και γύρισε, χωρίς χρονόμετρο. Ο χρόνος προτείνεται και
  // δεν μπαίνει μόνος του: μπορεί απλώς να γράφει τώρα κάτι που έκανε το πρωί.
  const canUseOpenTime =
    duration === '' &&
    seconds === 0 &&
    openFor >= MIN_OPEN_SECONDS &&
    isStillTraining(workout) &&
    localDay(new Date(workout.started_at)) === localDay(new Date(workout.created_at));

  const saveDuration = (next: number) => {
    setDurationError(false);
    setDuration(formatDurationInput(next));
    setStopwatch(workout.id, next);
    void setWorkoutDuration(workout.id, next);
  };

  const onDistanceBlur = () => {
    const { value, invalid } = parseDistanceKm(distance);
    setDistanceError(invalid);
    if (!invalid && value !== workout.distance_km) void updateWorkoutDistance(workout.id, value);
  };

  const onDurationBlur = () => {
    if (duration.trim() !== '') {
      const next = parseDurationInput(duration);
      if (next == null) setDurationError(true);
      else saveDuration(next);
      return;
    }
    setDurationError(false);
    // Κενό πεδίο που δεν είχε τιμή: ό,τι έχει μετρήσει το χρονόμετρο μένει.
    if (workout.duration_seconds == null) return;
    clearStopwatch(workout.id);
    void setWorkoutDuration(workout.id, null);
  };

  return (
    <div className="space-y-5">
      {showDistance && (
        <Field
          label={t('workout.distanceKm')}
          error={distanceError && t('activities.distanceInvalid')}
          hint={
            pace && (
              <>
                {t('workout.pace')}: <span className="font-mono tabular-nums">{pace}</span>
              </>
            )
          }
        >
          <Input
            type="number"
            value={distance}
            onChange={(e) => {
              setDistance(e.target.value);
              setDistanceError(false);
            }}
            onBlur={onDistanceBlur}
            className="font-mono tabular-nums"
          />
        </Field>
      )}

      <Field
        label={t('workout.duration')}
        error={durationError && t('activities.durationInvalid')}
        hint={
          canUseOpenTime ? (
            <>
              {t('activities.openFor', { time: formatHMS(openFor) })}{' '}
              <button
                type="button"
                onClick={() => saveDuration(openFor)}
                className="font-medium text-foreground underline underline-offset-2 tap:hit-area"
              >
                {t('activities.useOpenFor')}
              </button>
            </>
          ) : (
            t('activities.durationHint')
          )
        }
      >
        <Input
          value={duration}
          onChange={(e) => {
            setDuration(e.target.value);
            setDurationError(false);
          }}
          onBlur={onDurationBlur}
          placeholder={t('activities.durationPlaceholder')}
          className="font-mono tabular-nums"
        />
      </Field>

      <FieldGroup label={t('workout.feel')}>
        <FeelPicker
          value={workout.feel}
          onChange={(feel) => void updateWorkoutMeta(workout.id, { feel })}
        />
      </FieldGroup>

      <Field label={t('workout.notes')}>
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => void updateWorkoutMeta(workout.id, { notes: notes.trim() || null })}
          rows={4}
          placeholder={t('workout.notesPlaceholder')}
        />
      </Field>
    </div>
  );
}
