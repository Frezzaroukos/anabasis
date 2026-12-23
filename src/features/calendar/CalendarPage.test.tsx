import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/ui/toast';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { CalendarPage } from './CalendarPage';
import { db } from '@/lib/db';
import { setCurrentUserId } from '@/lib/db/session';
import { SEED_ACTIVITIES } from '@/lib/db/seeds';
import { createProgram, createProgramDay, endWorkout, localDay, startWorkout } from '@/lib/db/queries';
import {
  createScheduledSession,
  startScheduledSession,
  weeklyDates,
} from '@/lib/db/scheduledSessions';
import { chooseAction } from '@/test/menu';

/**
 * Το Calendar είναι πλέον το σημείο εκκίνησης καταγραφής (ARCHITECTURE-V4 §1-2):
 * επιλογή μέρας → «+ Προπόνηση» → πρόγραμμα-μέρα (linked, auto-αρίθμηση) ή
 * ad-hoc (χωρίς σύνδεση). Ημερομηνία σταθεροποιημένη με fake timers ώστε το
 * «σήμερα» της κάθε δοκιμής να είναι προβλέψιμο μέσα στο πλέγμα του μήνα.
 */
const FIXED_NOW = new Date('2026-08-15T12:00:00.000Z');

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

beforeEach(async () => {
  // Μόνο το Date μοκάρεται (χωρίς vi.useFakeTimers()) — το testing-library
  // `waitFor` βασίζεται σε πραγματικά setTimeout για polling.
  vi.setSystemTime(FIXED_NOW);
  setCurrentUserId('calendar-add-workout-test');
  await db.workouts.clear();
  await db.programs.clear();
  await db.program_days.clear();
  await db.program_exercises.clear();
  await db.activities.clear();
  await db.body_metrics.clear();
  await db.scheduled_sessions.clear();
  await db.activities.bulkAdd(SEED_ACTIVITIES);
});

afterEach(() => {
  vi.useRealTimers();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

const wrap = (ui: React.ReactNode, path = '/calendar') => (
  <I18nextProvider i18n={i18next}>
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        {ui}
        <LocationProbe />
      </MemoryRouter>
    </ToastProvider>
  </I18nextProvider>
);

describe('CalendarPage — add workout από την επιλεγμένη μέρα', () => {
  it('πρόγραμμα-μέρα: φτιάχνει linked workout στην επιλεγμένη (backdated) μέρα και πλοηγεί στο active', async () => {
    const program = await createProgram('Split');
    const upper = await createProgramDay(program.id, 'Upper');

    render(wrap(<CalendarPage />));

    // Επιλογή της 1ης του μήνα — σίγουρα διαφορετική από το «σήμερα» (15/08).
    fireEvent.click(await screen.findByText('1'));

    fireEvent.click(screen.getByRole('button', { name: en.calendar.logDay }));
    fireEvent.click(await screen.findByRole('button', { name: /Upper #1/ }));

    await waitFor(async () => {
      const rows = await db.workouts.toArray();
      expect(rows).toHaveLength(1);
    });

    const [workout] = await db.workouts.toArray();
    expect(workout!.program_id).toBe(program.id);
    expect(workout!.program_day_id).toBe(upper.id);
    expect(workout!.workout_type).toBe('Upper #1');
    expect(localDay(new Date(workout!.started_at))).toBe('2026-08-01');

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/workout/active'),
    );
  });

  it('με δικό του όνομα: φτιάχνει προπόνηση χωρίς πρόγραμμα, με αυτό το όνομα', async () => {
    render(wrap(<CalendarPage />));
    await startNamed('Χαλαρά με φίλους');

    const [workout] = await db.workouts.toArray();
    expect(workout!.program_id).toBeNull();
    expect(workout!.program_day_id).toBeNull();
    expect(workout!.activity_kind).toBe('strength');
    expect(workout!.workout_type).toBe('Χαλαρά με φίλους');
    expect(localDay(new Date(workout!.started_at))).toBe('2026-08-15');
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/workout/active'),
    );
  });

  it('το όνομα μιας δραστηριότητας ανοίγει εκείνη, όχι προπόνηση με σετ', async () => {
    render(wrap(<CalendarPage />));
    await startNamed('basketball with friends');
    const [workout] = await db.workouts.toArray();
    expect(workout!.activity_kind).toBe('basketball');
    expect(workout!.workout_type).toBe('basketball with friends');
  });

  it('συνεχίζει μόνο του την αρίθμηση όσων μετρούν στο όνομα', async () => {
    const last = await startWorkout('strength', '2026-08-10', null, null, 'Upper (44)');
    await endWorkout(last.id);
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.logDay }));
    fireEvent.click(await screen.findByRole('button', { name: 'Upper (45)' }));
    await waitFor(async () => expect(await db.workouts.count()).toBe(2));
    const started = (await db.workouts.toArray()).find((w) => w.id !== last.id);
    expect(started!.workout_type).toBe('Upper (45)');
  });

  it('με ανοιχτή προπόνηση δεν ανοίγει δεύτερη, και λέει γιατί', async () => {
    await startWorkout('strength', '2026-08-15');
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.logDay }));
    fireEvent.click(await screen.findByRole('button', { name: en.dashboard.start }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.workout.alreadyOpen);
    expect(await db.workouts.count()).toBe(1);
  });
});

async function startNamed(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: en.calendar.logDay }));
  fireEvent.change(await screen.findByLabelText(en.log.free), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: en.dashboard.start }));
  await waitFor(async () => expect(await db.workouts.count()).toBe(1));
}

describe('CalendarPage — πλέγμα ημερών', () => {
  it('η μέρα που προπονήθηκες δείχνει πόσα μέτρα έδωσε, οι άλλες τίποτα', async () => {
    const workout = await startWorkout('strength', '2026-08-10');
    await endWorkout(workout.id);
    render(wrap(<CalendarPage />));
    expect(await screen.findByRole('button', { name: /August 10, 2026, \+10 m/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tuesday, August 11, 2026' })).toBeTruthy();
    expect(screen.getByText('1 workout this month · +10 m')).toBeTruthy();
  });

  it('σε άλλον μήνα εμφανίζεται η επιστροφή στο σήμερα', async () => {
    render(wrap(<CalendarPage />));
    expect(screen.queryByRole('button', { name: en.calendar.today })).toBeNull();
    fireEvent.click(await screen.findByLabelText(en.calendar.next));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.today }));
    expect(await screen.findByRole('heading', { name: /August 2026/ })).toBeTruthy();
  });

  it('ανοίγει στη μέρα που ζητήθηκε από την αρχική', async () => {
    render(wrap(<CalendarPage />, '/calendar?day=2026-07-04'));
    const day = await screen.findByRole('button', { name: /July 4, 2026/ });
    expect(day.getAttribute('aria-pressed')).toBe('true');
  });

  it('μελλοντική μέρα προγραμματίζεται, δεν καταγράφεται', async () => {
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: /August 20, 2026/ }));
    expect(await screen.findByText(en.calendar.emptyFuture)).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.calendar.logDay })).toBeNull();
    expect(screen.getByRole('button', { name: en.calendar.scheduleSession })).toBeTruthy();
  });
});

/**
 * Planner (v19): planned sessions στο ημερολόγιο — δημιουργία, εβδομαδιαία
 * επανάληψη, start→active workout και delete με confirm.
 */
describe('CalendarPage — προγραμματισμένες προπονήσεις', () => {
  const today = localDay(new Date(FIXED_NOW));

  it('το Schedule session έχει στόχο ≥44px και ανοίγει με click, όχι μόνο με Enter', async () => {
    render(wrap(<CalendarPage />));
    const btn = await screen.findByRole('button', { name: en.calendar.scheduleSession });
    // h-11 = 44px
    expect(btn.className).toMatch(/\bh-11\b/);
    fireEvent.click(btn);
    expect(await screen.findByPlaceholderText(en.calendar.sessionTitlePlaceholder)).toBeTruthy();
    expect(screen.getByText(en.calendar.newScheduled)).toBeTruthy();
  });

  it('δημιουργεί planned session από τη φόρμα και τη δείχνει στη μέρα', async () => {
    render(wrap(<CalendarPage />));
    await waitFor(() => expect(screen.getByText(en.calendar.scheduleSession)).toBeTruthy());

    fireEvent.click(screen.getByText(en.calendar.scheduleSession));
    const title = await screen.findByPlaceholderText(en.calendar.sessionTitlePlaceholder);
    fireEvent.change(title, { target: { value: 'Planner UI' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await waitFor(async () => expect(await db.scheduled_sessions.count()).toBe(1));
    const [row] = await db.scheduled_sessions.toArray();
    expect(row).toMatchObject({ title: 'Planner UI', date: today, status: 'planned' });
    expect(await screen.findByText('Planner UI')).toBeTruthy();
    expect(screen.getByRole('button', { name: /August 15, 2026, Planned/ })).toBeTruthy();
  });

  it('επαναλαμβάνει εβδομαδιαία για N εβδομάδες (N rows, +7 ημέρες)', async () => {
    render(wrap(<CalendarPage />));
    await waitFor(() => expect(screen.getByText(en.calendar.scheduleSession)).toBeTruthy());
    fireEvent.click(screen.getByText(en.calendar.scheduleSession));

    fireEvent.change(await screen.findByPlaceholderText(en.calendar.sessionTitlePlaceholder), {
      target: { value: 'Weekly UI' },
    });
    fireEvent.change(screen.getByLabelText(en.calendar.repeatWeeks), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await waitFor(async () => expect(await db.scheduled_sessions.count()).toBe(3));
    const dates = (await db.scheduled_sessions.toArray()).map((s) => s.date).sort();
    expect(dates).toEqual(weeklyDates(today, 3).sort());
  });

  it('το πεδίο με τις εβδομάδες αδειάζει, δέχεται νέο αριθμό και μένει στα όρια', async () => {
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByText(en.calendar.scheduleSession));
    const weeks = (await screen.findByLabelText(en.calendar.repeatWeeks)) as HTMLInputElement;

    fireEvent.change(weeks, { target: { value: '' } });
    expect(weeks.value).toBe('');
    fireEvent.change(weeks, { target: { value: '3' } });
    expect(weeks.value).toBe('3');
    expect(screen.getByText('Creates 3 sessions, one every 7 days.')).toBeTruthy();

    fireEvent.change(weeks, { target: { value: '999' } });
    fireEvent.blur(weeks);
    expect(weeks.value).toBe('52');
    fireEvent.change(weeks, { target: { value: '' } });
    fireEvent.blur(weeks);
    expect(weeks.value).toBe('1');
  });

  it('«Ξεκίνα» δημιουργεί workout, το συνδέει και πλοηγεί στο active', async () => {
    const scheduled = await createScheduledSession({ date: today, title: 'Start Me' });

    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: en.dashboard.start }));

    await waitFor(async () => expect(await db.workouts.count()).toBe(1));
    const [workout] = await db.workouts.toArray();
    const row = await db.scheduled_sessions.get(scheduled.id);
    expect(row!.workout_id).toBe(workout!.id);
    expect(workout!.workout_type).toBe('Start Me');
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/workout/active'),
    );
  });

  it('όταν ολοκληρωθεί, η μέρα τη δείχνει μία φορά, ως προπόνηση', async () => {
    const session = await createScheduledSession({ date: '2026-08-15', title: 'Morning Push' });
    const { workoutId } = (await startScheduledSession(session))!;
    await endWorkout(workoutId);
    render(wrap(<CalendarPage />));

    const row = await screen.findByRole('link', { name: /^Morning Push/ });
    expect(row.getAttribute('href')).toBe(`/history/${workoutId}`);
    expect(screen.getAllByText('Morning Push')).toHaveLength(1);
  });

  it('το Skip αλλάζει status και εξαφανίζει το planned marker', async () => {
    const scheduled = await createScheduledSession({ date: today, title: 'Skip Me' });

    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByText('Skip Me'));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.sessionSkip }));

    await waitFor(async () => {
      const row = await db.scheduled_sessions.get(scheduled.id);
      expect(row!.status).toBe('skipped');
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /, Planned/ })).toBeNull());
  });

  it('το Delete ζητά confirm και αφαιρεί το planned session', async () => {
    const scheduled = await createScheduledSession({ date: today, title: 'Delete Me' });

    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByText('Delete Me'));
    fireEvent.click(await screen.findByLabelText(en.calendar.sessionDeleteTitle));
    fireEvent.click(await screen.findByRole('button', { name: en.common.delete }));

    await waitFor(async () => {
      const row = await db.scheduled_sessions.get(scheduled.id);
      expect(row!.deleted_at).not.toBeNull();
    });
    await waitFor(() => expect(screen.queryByText('Delete Me')).toBeNull());
  });
});

describe('CalendarPage — accessibility (πλέγμα ημερών)', () => {
  it('κάθε κελί ημέρας έχει πλήρες aria-label ημερομηνίας', async () => {
    render(wrap(<CalendarPage />));
    // 15/08/2026 = Σάββατο· το «σήμερα» έχει γεμάτο όνομα ημέρας/μήνα/έτους.
    const cell = await screen.findByRole('button', {
      name: /Saturday, August 15, 2026/i,
    });
    expect(cell).toBeTruthy();
  });

  it('η σημερινή μέρα φέρει aria-current="date" και μόνο αυτή', async () => {
    render(wrap(<CalendarPage />));
    const todayCell = await screen.findByRole('button', {
      name: /Saturday, August 15, 2026/i,
    });
    expect(todayCell.getAttribute('aria-current')).toBe('date');
    const others = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-current') === 'date');
    expect(others).toHaveLength(1);
  });

  it('το επιλεγμένο κελί φέρει aria-pressed', async () => {
    render(wrap(<CalendarPage />));
    const todayCell = await screen.findByRole('button', {
      name: /Saturday, August 15, 2026/i,
    });
    expect(todayCell.getAttribute('aria-pressed')).toBe('true');

    const first = await screen.findByRole('button', { name: /Saturday, August 1, 2026/i });
    fireEvent.click(first);
    await waitFor(() => expect(first.getAttribute('aria-pressed')).toBe('true'));
    expect(todayCell.getAttribute('aria-pressed')).toBe('false');
  });

  it('βέλος δεξιά μετακινεί την επιλογή στην επόμενη μέρα (keyboard)', async () => {
    render(wrap(<CalendarPage />));
    const todayCell = await screen.findByRole('button', {
      name: /Saturday, August 15, 2026/i,
    });
    fireEvent.keyDown(todayCell, { key: 'ArrowRight' });
    const next = await screen.findByRole('button', { name: /Sunday, August 16, 2026/i });
    await waitFor(() => expect(next.getAttribute('aria-pressed')).toBe('true'));
  });

  it('το πλήκτρο Home πάει στη Δευτέρα της εβδομάδας', async () => {
    render(wrap(<CalendarPage />));
    const todayCell = await screen.findByRole('button', {
      name: /Saturday, August 15, 2026/i,
    });
    fireEvent.keyDown(todayCell, { key: 'Home' });
    const monday = await screen.findByRole('button', { name: /Monday, August 10, 2026/i });
    await waitFor(() => expect(monday.getAttribute('aria-pressed')).toBe('true'));
  });
});

describe('CalendarPage — καταγραφή μέρας και διόρθωση', () => {
  const today = localDay(new Date(FIXED_NOW));

  it('μετονομάζει προπόνηση και τη διαγράφει με αναίρεση', async () => {
    const workout = await startWorkout('strength', today, null, null, 'Push day');
    await endWorkout(workout.id);

    render(wrap(<CalendarPage />));
    expect(await screen.findByRole('link', { name: /Push day/ })).toBeTruthy();

    await chooseAction('Push day', en.common.edit);
    const name = await screen.findByDisplayValue('Push day');
    fireEvent.change(name, { target: { value: 'Pull day' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await waitFor(async () => {
      const row = await db.workouts.get(workout.id);
      expect(row!.workout_type).toBe('Pull day');
    });
    expect(await screen.findByRole('link', { name: /Pull day/ })).toBeTruthy();

    await chooseAction('Pull day', en.common.delete);
    const confirm = await screen.findByRole('dialog', { name: en.calendar.deleteWorkoutTitle });
    fireEvent.click(within(confirm).getByRole('button', { name: en.common.delete }));
    await waitFor(async () => {
      const row = await db.workouts.get(workout.id);
      expect(row!.deleted_at).not.toBeNull();
    });

    fireEvent.click(await screen.findByRole('button', { name: en.common.undo }));
    await waitFor(async () => {
      const row = await db.workouts.get(workout.id);
      expect(row!.deleted_at).toBeNull();
    });
    expect(await screen.findByRole('link', { name: /Pull day/ })).toBeTruthy();
  });

  it('τα βελάκια μήνα (prev/next) έχουν προσβάσιμο όνομα', async () => {
    render(wrap(<CalendarPage />));
    expect(await screen.findByRole('button', { name: en.calendar.prev })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.calendar.next })).toBeTruthy();
  });
});
