import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import type { SkillStep } from '@/lib/db/types';
import { StepFormSheet } from './StepFormSheet';

beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  }
});

const STEP: SkillStep = {
  id: 'step-1',
  skill_id: 'skill-1',
  step_number: 1,
  name: 'Tuck Front Lever',
  description: '',
  target_type: 'negatives',
  target_value: 10,
  target_unit: 'sec',
  added_weight_kg: 7,
  benchmark_video_url: null,
  prerequisites: [],
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

function openForm(initial?: SkillStep) {
  const onSubmit = vi.fn();
  render(
    <I18nextProvider i18n={i18next}>
      <StepFormSheet open onClose={() => {}} onSubmit={onSubmit} initial={initial} />
    </I18nextProvider>,
  );
  return onSubmit;
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('StepFormSheet', () => {
  it('φτιάχνει βήμα με στόχο και πρόσθετο βάρος', async () => {
    const onSubmit = openForm();
    type('Step name', 'Weighted pull-up');
    type('Target', '5');
    type('Unit', 'reps');
    type('Added weight (kg)', '12,5');
    save();

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Weighted pull-up',
          target_value: 5,
          target_unit: 'reps',
          target_type: 'reps',
          added_weight_kg: 12.5,
        }),
      ),
    );
  });

  it('όσο δεν αγγίζεις το βάρος, μένει ακριβώς όπως ήταν αποθηκευμένο', async () => {
    const onSubmit = openForm({ ...STEP, added_weight_kg: 11.339 });
    type('Step name', 'Tuck');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ added_weight_kg: 11.339 })),
    );
  });

  it('δεν φτιάχνει βήμα χωρίς όνομα ή στόχο', () => {
    const onSubmit = openForm();
    type('Step name', 'Tuck');
    save();
    type('Target', '0');
    save();
    type('Step name', ' ');
    type('Target', '10');
    save();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('η διόρθωση κρατά ό,τι δεν άγγιξες', async () => {
    const onSubmit = openForm(STEP);
    expect(field('Added weight (kg)').value).toBe('7');
    type('Target', '15');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Tuck Front Lever',
          target_type: 'negatives',
          target_value: 15,
          added_weight_kg: 7,
        }),
      ),
    );
  });

  it('το κενό βάρος σημαίνει μόνο με το σώμα', async () => {
    const onSubmit = openForm(STEP);
    type('Added weight (kg)', '');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ added_weight_kg: null })),
    );
  });

  it('η μονάδα δείχνει όλες τις προτάσεις πριν γράψεις', () => {
    openForm(STEP);
    fireEvent.focus(field('Unit'));
    fireEvent.click(screen.getByRole('button', { name: 'reps' }));
    expect(field('Unit').value).toBe('reps');
  });
});
