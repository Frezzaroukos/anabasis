import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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
import { createScheduledSession, weeklyDates } from '@/lib/db/scheduledSessions';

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

const wrap = (ui: React.ReactNode) => (
  <I18nextProvider i18n={i18next}>
    <ToastProvider>
      <MemoryRouter>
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
    await waitFor(() => expect(screen.getByText('1')).toBeTruthy());
    fireEvent.click(screen.getByText('1'));

    fireEvent.click(screen.getByText(en.calendar.addWorkout));
    await waitFor(() => expect(screen.getByText('Upper')).toBeTruthy());
    fireEvent.click(screen.getByText('Upper'));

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

  it('ad-hoc: γράφεις ελεύθερο κείμενο και φτιάχνει unlinked workout με αυτό το label', async () => {
    render(wrap(<CalendarPage />));

    // «Σήμερα» παραμένει η προεπιλεγμένη μέρα — δεν αλλάζουμε επιλογή.
    await waitFor(() => expect(screen.getByText(en.calendar.addWorkout)).toBeTruthy());
    fireEvent.click(screen.getByText(en.calendar.addWorkout));

    // Πλέον ΔΕΝ υπάρχει λίστα από 5 προκαθορισμένα activities — ένα πεδίο
    // ελεύθερου κειμένου. Ό,τι γράψεις γίνεται το label της προπόνησης.
    const input = await screen.findByPlaceholderText(en.calendar.adHocPlaceholder);
    fireEvent.change(input, { target: { value: 'Χαλαρά με φίλους' } });
    fireEvent.click(screen.getByLabelText(en.calendar.adHocStart));

    await waitFor(async () => {
      const rows = await db.workouts.toArray();
      expect(rows).toHaveLength(1);
    });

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

  it('ad-hoc: το όνομα μιας δραστηριότητας ανοίγει εκείνη, όχι προπόνηση με σετ', async () => {
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByText(en.calendar.addWorkout));
    const input = await screen.findByPlaceholderText(en.calendar.adHocPlaceholder);
    fireEvent.change(input, { target: { value: 'basketball with friends' } });
    fireEvent.click(screen.getByLabelText(en.calendar.adHocStart));

    await waitFor(async () => expect(await db.workouts.count()).toBe(1));
    const [workout] = await db.workouts.toArray();
    expect(workout!.activity_kind).toBe('basketball');
    expect(workout!.workout_type).toBe('basketball with friends');
  });

  it('ad-hoc: το κουμπί έναρξης είναι ανενεργό όσο το πεδίο είναι κενό', async () => {
    render(wrap(<CalendarPage />));

    await waitFor(() => expect(screen.getByText(en.calendar.addWorkout)).toBeTruthy());
    fireEvent.click(screen.getByText(en.calendar.addWorkout));

    const submit = (await screen.findByLabelText(en.calendar.adHocStart)) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const input = screen.getByPlaceholderText(en.calendar.adHocPlaceholder);
    fireEvent.change(input, { target: { value: '  ' } });
    expect(submit.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'Mini session' } });
    expect(submit.disabled).toBe(false);
  });
});

/**
 * Το adherence overlay έμπαινε σε ΚΑΘΕ κελί ξεχωριστά: με τα κενά ανάμεσά τους
 * διαβαζόταν σαν επτά κηλίδες αντί για «αυτή η εβδομάδα ήταν γεμάτη». Τώρα το
 * πλέγμα είναι γραμμές-εβδομάδες και το wash μπαίνει στη γραμμή. Τα tiers τα
 * καλύπτει το calendarMath.test.ts — εδώ κλειδώνουμε ότι το tint εφαρμόζεται
 * στο σωστό επίπεδο.
 */
describe('CalendarPage — πλέγμα ανά εβδομάδα', () => {
  it('κάθε εβδομάδα είναι δική της γραμμή 7 στηλών, και το κελί δεν κουβαλά tint', async () => {
    render(wrap(<CalendarPage />));
    await waitFor(() => expect(screen.getByText('3')).toBeTruthy());

    const cell = screen.getByText('3').closest('button');
    expect(cell).toBeTruthy();
    const row = cell!.parentElement!;
    expect(row.className).toContain('grid-cols-7');
    expect(cell!.className).not.toMatch(/bg-primary\//);
  });

  it('«σήμερα» σημαίνεται ΜΟΝΟ στον αριθμό — όχι και με ring στο κελί', async () => {
    render(wrap(<CalendarPage />));
    // 15/08/2026 = το σταθεροποιημένο «σήμερα».
    await waitFor(() => expect(screen.getByText('15')).toBeTruthy());

    const number = screen.getByText('15');
    expect(number.className).toContain('bg-primary');
    // Το ring του κελιού ανήκει πλέον στην ΕΠΙΛΕΓΜΕΝΗ μέρα, όχι στο σήμερα.
    // (Εδώ ταυτίζονται, οπότε ελέγχουμε ότι δεν υπάρχει διπλό ring-primary.)
    expect(number.closest('button')!.className).not.toContain('ring-primary ');
  });

  it('το Today μένει σταθερό όταν αλλάζεις μήνα', async () => {
    render(wrap(<CalendarPage />));
    await waitFor(() => expect(screen.getByText(/Today:/)).toBeTruthy());
    fireEvent.click(screen.getByLabelText(en.calendar.next));
    await waitFor(() => expect(screen.getByText(/Today:/)).toBeTruthy());
    expect(screen.getByText(en.calendar.backToToday)).toBeTruthy();
  });

  it('η υπόμνηση των κουκκίδων λείπει σε άδειο μήνα — δεν εξηγεί κάτι που δεν φαίνεται', async () => {
    render(wrap(<CalendarPage />));
    await waitFor(() => expect(screen.getByText('15')).toBeTruthy());
    expect(screen.queryByText(en.calendar.magnitudeHint)).toBeNull();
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
    // h-11 = 2.75rem = 44px. Πριν ήταν text-xs χωρίς ύψος: 16px, και ένα
    // tap λίγο έξω από τα γράμματα έπεφτε στο section από πίσω.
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
    expect(screen.getAllByTitle(en.calendar.planned).length).toBeGreaterThan(0);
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
    fireEvent.click(await screen.findByLabelText(en.calendar.sessionStart));

    await waitFor(async () => expect(await db.workouts.count()).toBe(1));
    const [workout] = await db.workouts.toArray();
    const row = await db.scheduled_sessions.get(scheduled.id);
    expect(row!.workout_id).toBe(workout!.id);
    expect(workout!.workout_type).toBe('Start Me');
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/workout/active'),
    );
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
    await waitFor(() => expect(screen.queryAllByTitle(en.calendar.planned)).toHaveLength(0));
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

  it('«Ξεκίνα σήμερα» ανοίγει κενή συνεδρία χωρίς το sheet προγράμματος', async () => {
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.logToday }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/workout/active'));
    const [workout] = await db.workouts.toArray();
    expect(localDay(new Date(workout!.started_at))).toBe(today);
    expect(workout!.ended_at).toBeNull();
  });

  it('«Καταγραφή για αυτή τη μέρα» βάζει τη συνεδρία στην επιλεγμένη παλιά μέρα', async () => {
    render(wrap(<CalendarPage />));
    fireEvent.click(await screen.findByRole('button', { name: /Saturday, August 1, 2026/i }));
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.logForDay }));
    await waitFor(async () => expect(await db.workouts.count()).toBe(1));
    const [workout] = await db.workouts.toArray();
    expect(localDay(new Date(workout!.started_at))).toBe('2026-08-01');
  });

  it('μετονομάζει προπόνηση και τη διαγράφει με αναίρεση', async () => {
    const workout = await startWorkout('strength', today, null, null, 'Push day');
    await endWorkout(workout.id);

    render(wrap(<CalendarPage />));
    expect(await screen.findByRole('link', { name: /Push day/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Push day' }));
    const name = await screen.findByDisplayValue('Push day');
    fireEvent.change(name, { target: { value: 'Pull day' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await waitFor(async () => {
      const row = await db.workouts.get(workout.id);
      expect(row!.workout_type).toBe('Pull day');
    });
    expect(await screen.findByRole('link', { name: /Pull day/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Pull day' }));
    fireEvent.click(await screen.findByRole('button', { name: en.common.delete }));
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
