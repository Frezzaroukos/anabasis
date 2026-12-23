import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import type { SetType } from '@/lib/db/types';
import { AddSetInline, type SetIntensity } from './AddSetInline';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18next}>{ui}</I18nextProvider>;

const REPS_LABEL = en.workout.reps; // "Reps"
const HOLD_LABEL = en.workout.holdSeconds; // "Hold (sec)"
const SAVE = en.workout.addSet; // "Add set"

describe('AddSetInline — hold vs reps flow', () => {
  it('wires aria-invalid + aria-describedby to the field error message', () => {
    render(wrap(<AddSetInline weighted initialWeight={100} onSave={() => {}} />));

    const reps = screen.getByLabelText(REPS_LABEL);
    fireEvent.change(reps, { target: { value: '0' } });

    expect(reps.getAttribute('aria-invalid')).toBe('true');
    const errId = reps.getAttribute('aria-describedby');
    expect(errId).toBeTruthy();
    const err = document.getElementById(errId!);
    expect(err?.textContent).toBe(en.workout.invalidReps);
    expect(err?.getAttribute('role')).toBe('alert');

    // Διόρθωση → το σφάλμα φεύγει και το describedby καθαρίζει.
    fireEvent.change(reps, { target: { value: '5' } });
    expect(reps.getAttribute('aria-invalid')).toBe('false');
    expect(reps.getAttribute('aria-describedby')).toBeNull();
  });

  it('links the weight validation error with aria-describedby', () => {
    render(wrap(<AddSetInline weighted initialWeight={100} initialReps={5} onSave={() => {}} />));
    const weight = screen.getByLabelText(/Weight/);
    fireEvent.change(weight, { target: { value: '5000' } });
    expect(weight.getAttribute('aria-invalid')).toBe('true');
    const errId = weight.getAttribute('aria-describedby');
    expect(document.getElementById(errId!)?.textContent).toBe(en.workout.invalidWeight);
  });

  it('accepts half/partial repetitions like 2.5 and rejects zero or >2-decimal reps', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} onSave={onSave} />));

    for (const bad of ['0', '2.555']) {
      fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: bad } });
      fireEvent.keyDown(screen.getByLabelText(REPS_LABEL), { key: 'Enter' });
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: SAVE })).toHaveProperty('disabled', true);
    }

    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledWith(null, 2.5, null, expect.anything(), []);
  });

  it('το «−» δεν μπαίνει καν στο πεδίο', () => {
    render(wrap(<AddSetInline weighted={false} onSave={vi.fn()} />));
    const reps = screen.getByLabelText<HTMLInputElement>(REPS_LABEL);
    fireEvent.change(reps, { target: { value: '-5' } });
    expect(reps.value).toBe('5');
  });

  it('allows AMRAP sets without numeric reps and passes per-set notes through intensity', () => {
    const onSave = vi.fn();
    render(
      wrap(
        <AddSetInline
          weighted
          initialWeight={18}
          setType="amrap"
          onSetTypeChange={() => {}}
          onSave={onSave}
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: en.workout.intensityShow }));
    fireEvent.change(screen.getByLabelText(en.workout.setNote), { target: { value: 'SAT rows' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledWith(
      18,
      null,
      null,
      expect.objectContaining({ notes: 'SAT rows' }),
      [],
    );
  });

  it.each([['11', '0'], ['0', '0'], ['8', '1.5']])('rejects invalid intensity RPE=%s, RIR=%s', (rpe, rir) => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} initialReps={8} onSave={onSave} />));
    fireEvent.click(screen.getByRole('button', { name: en.workout.intensityShow }));
    fireEvent.change(screen.getByLabelText(en.workout.rpe), { target: { value: rpe } });
    fireEvent.change(screen.getByLabelText(en.workout.rir), { target: { value: rir } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('rejects absurd magnitudes (stuck-zero typo) but accepts large-but-plausible loads', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted initialWeight={100} onSave={onSave} />));

    // 250 reps — σχεδόν σίγουρα κολλημένο μηδέν, απορρίπτεται
    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '2500' } });
    expect(screen.getByRole('button', { name: SAVE })).toHaveProperty('disabled', true);

    // 5000 kg — παράλογο, απορρίπτεται
    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/Weight/), { target: { value: '5000' } });
    expect(screen.getByRole('button', { name: SAVE })).toHaveProperty('disabled', true);

    // 300 kg × 5 — μεγάλο αλλά έγκυρο, περνά
    fireEvent.change(screen.getByLabelText(/Weight/), { target: { value: '300' } });
    expect(screen.getByRole('button', { name: SAVE })).toHaveProperty('disabled', false);
  });

  it('keeps values and announces failed writes, then allows an explicit retry', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new Error('disk error')).mockResolvedValue(undefined);
    render(wrap(<AddSetInline weighted initialWeight={40} initialReps={8} onSave={onSave} />));
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(en.workout.saveFailed));
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '8');
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '40');
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    // Επιτυχές save: τα reps ΜΕΝΟΥΝ (επόμενο σετ = 1 tap).
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '8');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('μετά από επιτυχές save κρατά βάρος+reps αλλά καθαρίζει RPE/RIR/σημείωση', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(wrap(<AddSetInline weighted initialWeight={60} initialReps={8} onSave={onSave} />));
    fireEvent.click(screen.getByText(en.workout.intensityShow));
    fireEvent.change(screen.getByLabelText(en.workout.rpe), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText(en.workout.rpe)).toHaveProperty('value', ''));
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '8');
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '60');
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith(60, 8, null, expect.anything(), []);
  });

  it('γεμίζει τα προηγούμενα όταν φτάνουν ΜΕΤΑ το πρώτο render, αλλά δεν πατά ό,τι πληκτρολόγησε ο χρήστης', () => {
    const onSave = vi.fn();
    const { rerender } = render(wrap(<AddSetInline weighted onSave={onSave} />));
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '');
    // Το IndexedDB απάντησε: «την προηγούμενη φορά 70kg × 6».
    rerender(wrap(<AddSetInline weighted initialWeight={70} initialReps={6} onSave={onSave} />));
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '70');
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '6');
    // Ο χρήστης αλλάζει τα reps· νέο initial (π.χ. άλλο latestSet) δεν τα ξαναγράφει.
    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '9' } });
    rerender(wrap(<AddSetInline weighted initialWeight={70} initialReps={7} onSave={onSave} />));
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '9');
  });

  it('serializes rapid keyboard saves until the first write finishes', async () => {
    let resolve!: () => void;
    const onSave = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    render(wrap(<AddSetInline weighted={false} initialReps={8} onSave={onSave} />));
    const input = screen.getByLabelText(REPS_LABEL);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(input.closest('fieldset')).toHaveProperty('disabled', true);
    await act(async () => resolve());
    expect(input.closest('fieldset')).toHaveProperty('disabled', false);
  });

  it('reps mode (default): δείχνει Reps, σώζει reps χωρίς hold', () => {
    const onSave = vi.fn<
      (w: number | null, r: number | null, h: number | null, i: SetIntensity) => void
    >();
    render(wrap(<AddSetInline weighted={false} onSave={onSave} />));

    expect(screen.getByLabelText(REPS_LABEL)).toBeTruthy();
    expect(screen.queryByLabelText(HOLD_LABEL)).toBeNull();

    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));

    expect(onSave).toHaveBeenCalledWith(null, 8, null, expect.anything(), []);
  });

  it('holdMode: δείχνει Hold (sec), σώζει hold χωρίς reps', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} holdMode onSave={onSave} />));

    expect(screen.getByLabelText(HOLD_LABEL)).toBeTruthy();
    expect(screen.queryByLabelText(REPS_LABEL)).toBeNull();

    fireEvent.change(screen.getByLabelText(HOLD_LABEL), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));

    expect(onSave).toHaveBeenCalledWith(null, null, 30, expect.anything(), []);
  });

  it('set type isometric → hold field ακόμη κι όταν holdMode=false', () => {
    render(wrap(<AddSetInline weighted={false} setType="isometric" onSetTypeChange={() => {}} onSave={() => {}} />));
    expect(screen.getByLabelText(HOLD_LABEL)).toBeTruthy();
    expect(screen.queryByLabelText(REPS_LABEL)).toBeNull();
  });

  it('weighted: σώζει βάρος (kg) + reps', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted onSave={onSave} />));

    fireEvent.change(screen.getByLabelText(/Weight/), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));

    expect(onSave).toHaveBeenCalledWith(40, 5, null, expect.anything(), []);
  });

  it('save disabled χωρίς reps', () => {
    render(wrap(<AddSetInline weighted={false} onSave={() => {}} />));
    expect(screen.getByRole('button', { name: SAVE })).toHaveProperty('disabled', true);
  });

  it('εναλλαγή σε hold type καθαρίζει stale reps (polish)', () => {
    function Controlled() {
      const [st, setSt] = useState<SetType>('normal');
      return <AddSetInline weighted={false} setType={st} onSetTypeChange={setSt} onSave={() => {}} />;
    }
    render(wrap(<Controlled />));

    // Γράψε reps, μετά διάλεξε isometric → εμφανίζεται hold, reps καθαρίζεται.
    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('radio', { name: en.setType.isometric }));

    expect(screen.getByLabelText(HOLD_LABEL)).toBeTruthy();
    expect(screen.queryByLabelText(REPS_LABEL)).toBeNull();

    // Πίσω σε normal → το Reps πεδίο είναι άδειο (δεν επέζησε το «8»).
    fireEvent.click(screen.getByRole('radio', { name: en.setType.normal }));
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '');
  });

  it('rest-pause ζητά mini-sets και τα σώζει ως ένα parent set', () => {
    const onSave = vi.fn();
    render(
      wrap(
        <AddSetInline
          weighted={false}
          setType="rest_pause"
          onSetTypeChange={() => {}}
          onSave={onSave}
        />,
      ),
    );

    fireEvent.change(screen.getByLabelText(REPS_LABEL), { target: { value: '8' } });
    const miniSets = screen.getByLabelText(en.workout.restPauseMiniSets);
    fireEvent.change(miniSets, { target: { value: '3, 2' } });
    fireEvent.click(screen.getByRole('button', { name: SAVE }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[1]).toBe(8);
    expect(onSave.mock.calls[0]?.[4]).toEqual([3, 2]);
  });
});

describe('AddSetInline — one-thumb steppers', () => {
  it('weight ±2.5 kg and reps ±1 without the keyboard, then saves the stepped values', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted initialWeight={60} initialReps={8} onSave={onSave} />));

    fireEvent.click(screen.getByRole('button', { name: '+2.5 kg' }));
    fireEvent.click(screen.getByRole('button', { name: '+2.5 kg' }));
    fireEvent.click(screen.getByRole('button', { name: '−2.5 kg' }));
    fireEvent.click(screen.getByRole('button', { name: en.workout.stepRepsDown }));
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '62.5');
    expect(screen.getByLabelText(REPS_LABEL)).toHaveProperty('value', '7');

    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]).toBe(62.5);
    expect(onSave.mock.calls[0]?.[1]).toBe(7);
  });

  it('lb steps by 5 and the save still stores kilograms', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted unit="lb" initialReps={5} onSave={onSave} />));
    fireEvent.click(screen.getByRole('button', { name: '+5 lb' }));
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '5');
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave.mock.calls[0]?.[0]).toBeCloseTo(2.27, 2);
  });

  it('reps never step below 1; blank + «+1» starts at 1', () => {
    render(wrap(<AddSetInline weighted={false} onSave={() => {}} />));
    const reps = screen.getByLabelText(REPS_LABEL);
    fireEvent.click(screen.getByRole('button', { name: en.workout.stepRepsDown }));
    expect(reps).toHaveProperty('value', '');
    fireEvent.click(screen.getByRole('button', { name: en.workout.stepRepsUp }));
    expect(reps).toHaveProperty('value', '1');
    fireEvent.click(screen.getByRole('button', { name: en.workout.stepRepsDown }));
    expect(reps).toHaveProperty('value', '1');
  });

  it('holds step by 5 seconds and never below 1', () => {
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} holdMode initialHoldSeconds={5} onSave={onSave} />));
    const down = en.workout.stepHoldDown.replace('{{n}}', '5');
    const up = en.workout.stepHoldUp.replace('{{n}}', '5');
    fireEvent.click(screen.getByRole('button', { name: down }));
    expect(screen.getByLabelText(HOLD_LABEL)).toHaveProperty('value', '5');
    fireEvent.click(screen.getByRole('button', { name: up }));
    fireEvent.click(screen.getByRole('button', { name: up }));
    expect(screen.getByLabelText(HOLD_LABEL)).toHaveProperty('value', '15');
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(onSave.mock.calls[0]?.[2]).toBe(15);
  });

  it('a stepper tap counts as an edit: late "last time" values do not overwrite it', () => {
    const { rerender } = render(wrap(<AddSetInline weighted onSave={() => {}} />));
    fireEvent.click(screen.getByRole('button', { name: '+2.5 kg' }));
    rerender(wrap(<AddSetInline weighted initialWeight={80} onSave={() => {}} />));
    expect(screen.getByLabelText(/Weight/)).toHaveProperty('value', '2.5');
  });
});

describe('AddSetInline — focus after save on touch screens', () => {
  const setPointer = (coarse: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: coarse && query === '(pointer: coarse)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it('a tap on «Add set» does not re-open the soft keyboard', async () => {
    setPointer(true);
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} initialReps={8} onSave={onSave} />));
    const button = screen.getByRole('button', { name: SAVE });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement).not.toBe(screen.getByLabelText(REPS_LABEL));
    vi.unstubAllGlobals();
  });

  it('Enter/«Done» keeps the keyboard flow: focus returns to reps', async () => {
    setPointer(true);
    const onSave = vi.fn();
    render(wrap(<AddSetInline weighted={false} initialReps={8} onSave={onSave} />));
    const reps = screen.getByLabelText(REPS_LABEL);
    fireEvent.keyDown(reps, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(reps));
    vi.unstubAllGlobals();
  });

  it('with a mouse, a click still returns focus to reps (desktop typing flow)', async () => {
    setPointer(false);
    render(wrap(<AddSetInline weighted={false} initialReps={8} onSave={() => {}} />));
    fireEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(REPS_LABEL)));
    vi.unstubAllGlobals();
  });

  it('η φόρμα ξεκλειδώνει και παίρνει focus μαζί, όχι ένα καρέ αργότερα', async () => {
    setPointer(false);
    // Με καρέ που δεν έρχεται ποτέ, το focus πρέπει να έχει ήδη γίνει.
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    try {
      let finish = () => {};
      const saving = new Promise<void>((resolve) => {
        finish = resolve;
      });
      render(wrap(<AddSetInline weighted initialWeight={40} initialReps={5} onSave={() => saving} />));
      const fields = screen.getByRole('group');
      const weight = screen.getByLabelText<HTMLInputElement>('Weight (kg)');
      fireEvent.click(screen.getByRole('button', { name: SAVE }));
      expect(fields.getAttribute('aria-busy')).toBe('true');

      await act(async () => finish());
      expect(fields.getAttribute('aria-busy')).toBe('false');
      expect(document.activeElement).toBe(screen.getByLabelText(REPS_LABEL));

      weight.focus();
      fireEvent.change(weight, { target: { value: '45' } });
      expect(document.activeElement).toBe(weight);
      expect(weight.value).toBe('45');
    } finally {
      frame.mockRestore();
    }
    vi.unstubAllGlobals();
  });
});
