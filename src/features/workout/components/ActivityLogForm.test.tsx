import { describe, expect, it, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { ActivityLogForm } from './ActivityLogForm';
import { formatDurationInput, parseDurationInput } from '@/features/activities/duration';
import { readStopwatchSeconds, setStopwatch } from '@/hooks/useManualStopwatch';
import { db } from '@/lib/db';
import { startWorkout } from '@/lib/db/queries';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18next}>{ui}</I18nextProvider>;

describe('duration parsing', () => {
  it('δέχεται 25, 25:30 και 1:05:00 — αρνείται αρνητικά/0/άκυρα/>24h', () => {
    expect(parseDurationInput('25')).toBe(25 * 60);
    expect(parseDurationInput('25:30')).toBe(25 * 60 + 30);
    expect(parseDurationInput('1:05:00')).toBe(3600 + 5 * 60);
    expect(parseDurationInput(' 0 ')).toBeNull();
    expect(parseDurationInput('-5')).toBeNull();
    expect(parseDurationInput('25:75')).toBeNull();
    expect(parseDurationInput('1:65:00')).toBeNull();
    expect(parseDurationInput('25:00')).toBe(1500);
    expect(parseDurationInput('24:00:00')).toBe(86400);
    expect(parseDurationInput('24:00:01')).toBeNull();
  });

  it('μορφοποιεί πάντα σε mm:ss ή h:mm:ss', () => {
    expect(formatDurationInput(1500)).toBe('25:00');
    expect(formatDurationInput(3900)).toBe('1:05:00');
    expect(formatDurationInput(59)).toBe('0:59');
  });
});

describe('ActivityLogForm', () => {
  it('δείχνει απόσταση+ρυθμό για δραστηριότητα run, όχι για basketball', async () => {
    const run = await startWorkout('run');
    const { unmount } = render(wrap(<ActivityLogForm workout={run} />));
    expect(screen.getByLabelText('Distance (km)')).toBeTruthy();
    unmount();

    const basketball = await startWorkout('basketball');
    render(wrap(<ActivityLogForm workout={basketball} />));
    expect(screen.queryByLabelText('Distance (km)')).toBeNull();
  });

  it('αποθηκεύει απόσταση στο blur μέσω updateWorkoutDistance', async () => {
    const run = await startWorkout('run');
    render(wrap(<ActivityLogForm workout={run} />));

    const input = screen.getByLabelText('Distance (km)');
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);

    await waitFor(async () => {
      const updated = await db.workouts.get(run.id);
      expect(updated?.distance_km).toBe(5);
    });
  });

  it('χειροκίνητη διάρκεια «25» → 1500s και pace 5:00/km για 5km', async () => {
    const run = await startWorkout('run');
    render(wrap(<ActivityLogForm workout={run} />));

    const distance = screen.getByLabelText('Distance (km)');
    fireEvent.change(distance, { target: { value: '5' } });
    fireEvent.blur(distance);
    const duration = screen.getByLabelText('Duration');
    fireEvent.change(duration, { target: { value: '25' } });
    fireEvent.blur(duration);

    await waitFor(async () => {
      const updated = await db.workouts.get(run.id);
      expect(updated?.duration_seconds).toBe(1500);
    });
    expect(screen.getByText('5:00/km')).toBeTruthy();
  });

  it('γράφει το manual duration στο stopwatch key που διαβάζει το Save', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    });
    try {
      const run = await startWorkout('run');
      render(wrap(<ActivityLogForm workout={run} />));
      const duration = screen.getByLabelText('Duration');
      fireEvent.change(duration, { target: { value: '25:30' } });
      fireEvent.blur(duration);

      await waitFor(() => expect(readStopwatchSeconds(run.id)).toBe(25 * 60 + 30));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('αρνείται μηδενική απόσταση και άκυρη διάρκεια', async () => {
    const run = await startWorkout('run');
    render(wrap(<ActivityLogForm workout={run} />));

    const distance = screen.getByLabelText('Distance (km)');
    fireEvent.change(distance, { target: { value: '0' } });
    fireEvent.blur(distance);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    const duration = screen.getByLabelText('Duration');
    fireEvent.change(duration, { target: { value: '1:99' } });
    fireEvent.blur(duration);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);

    const updated = await db.workouts.get(run.id);
    expect(updated?.distance_km).toBeNull();
    expect(updated?.duration_seconds).toBeNull();
  });

  it('επιλέγει feel και το αποθηκεύει μέσω updateWorkoutMeta', async () => {
    const mobility = await startWorkout('mobility');
    render(wrap(<ActivityLogForm workout={mobility} />));

    fireEvent.click(screen.getByRole('button', { name: en.workout.feelScale[4] }));

    await waitFor(async () => {
      const updated = await db.workouts.get(mobility.id);
      expect(updated?.feel).toBe(4);
    });
  });

  it('το κενό πεδίο διάρκειας δεν σβήνει ό,τι μέτρησε το χρονόμετρο', async () => {
    const run = await startWorkout('run');
    setStopwatch(run.id, 1800);
    render(wrap(<ActivityLogForm workout={run} />));
    fireEvent.change(screen.getByLabelText('Distance (km)'), { target: { value: '6' } });
    fireEvent.focus(screen.getByLabelText('Duration'));
    fireEvent.blur(screen.getByLabelText('Duration'));

    expect(readStopwatchSeconds(run.id)).toBe(1800);
    expect(screen.getByText('5:00/km')).toBeTruthy();
  });

  it('σώζει την απόσταση χωρίς να χαθούν οι μισογραμμένες σημειώσεις', async () => {
    const run = await startWorkout('run');
    const view = render(wrap(<ActivityLogForm workout={run} />));
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Ζέστη' } });
    view.rerender(wrap(<ActivityLogForm workout={{ ...run, distance_km: 5 }} />));
    expect((screen.getByLabelText('Distance (km)') as HTMLInputElement).value).toBe('5');
    expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('Ζέστη');
  });

  describe('όταν δεν μετρήθηκε χρόνος', () => {
    const openedAgo = async (minutes: number, day?: string) => {
      const run = await startWorkout('run', day);
      const opened = new Date(Date.now() - minutes * 60_000).toISOString();
      return { ...run, created_at: opened, started_at: day ? run.started_at : opened };
    };
    const useIt = () => screen.queryByRole('button', { name: en.activities.useOpenFor });

    it('προτείνει τον χρόνο που ήταν ανοιχτή, και μπαίνει μόνο αν το πατήσεις', async () => {
      const run = await openedAgo(32);
      render(wrap(<ActivityLogForm workout={run} />));
      fireEvent.change(screen.getByLabelText('Distance (km)'), { target: { value: '5' } });
      expect(screen.queryByText(/\/km/)).toBeNull();

      fireEvent.click(useIt()!);
      expect((screen.getByLabelText('Duration') as HTMLInputElement).value).toMatch(/^32:0\d$/);
      expect(screen.getByText(/^6:2\d\/km$/)).toBeTruthy();
      await waitFor(async () =>
        expect((await db.workouts.get(run.id))!.duration_seconds).toBeGreaterThanOrEqual(32 * 60),
      );
    });

    it('δεν προτείνει τίποτα για κάτι που μόλις άνοιξες ή έγινε άλλη μέρα', async () => {
      const { unmount } = render(wrap(<ActivityLogForm workout={await openedAgo(1)} />));
      expect(useIt()).toBeNull();
      unmount();
      render(wrap(<ActivityLogForm workout={await openedAgo(32, '2026-11-18')} />));
      expect(useIt()).toBeNull();
    });
  });
});
