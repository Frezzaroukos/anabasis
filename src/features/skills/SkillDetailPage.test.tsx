import { describe, expect, it, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@/i18n/en.json';
import { SkillDetailPage } from './SkillDetailPage';
import { db } from '@/lib/db';
import { SEED_SKILLS, SEED_SKILL_STEPS } from '@/lib/db/seeds';
import {
  achieveStep,
  addSkillStep,
  createSkill,
  getSkillProgress,
  getSkillStepStats,
  getStepCompletions,
} from '@/lib/db/queries';
import { chooseAction } from '@/test/menu';
import { recordScreens } from '@/test/screens';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
});

const renderAt = (skillId: string) =>
  render(
    <I18nextProvider i18n={i18next}>
      <MemoryRouter initialEntries={[`/skills/${skillId}`]}>
        <Routes>
          <Route path="/skills/:skillId" element={<SkillDetailPage />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );

describe('SkillDetailPage', () => {
  it('render-άρει τη σκάλα βημάτων ενός skill', async () => {
    const planche = SEED_SKILLS.find((s) => s.name === 'Planche')!;
    renderAt(planche.id);
    await waitFor(() => expect(screen.getByText('Planche')).toBeTruthy());
    // τα πραγματικά seeded βήματα
    expect(screen.getAllByText('Planche Lean').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Full Planche').length).toBeGreaterThan(0);
    // στόχος ορατός
    await waitFor(() =>
      expect(screen.getAllByText(/Target:/).length).toBeGreaterThan(0),
    );
  });
});

describe('SkillDetailPage — άνοιγμα', () => {
  it('με βήματα που πέτυχες, δεν δείχνει ούτε στιγμή ότι είσαι στο μηδέν', async () => {
    const lever = SEED_SKILLS.find((s) => s.name === 'Front Lever')!;
    const [first] = SEED_SKILL_STEPS.filter((s) => s.skill_id === lever.id && s.step_number === 1);
    await achieveStep(lever.id, first!.id, first!.target_value);
    const screens = recordScreens();
    renderAt(lever.id);
    expect(await screen.findByText(new RegExp(`^1/\\d+ ${en.skills.stepsDone}`))).toBeTruthy();
    expect(screens.filter((text) => /\b0\/\d/.test(text))).toEqual([]);
  });

  it('skill που σβήστηκε: το λέει, δεν μένει στη «φόρτωση»', async () => {
    renderAt('gone');
    expect(await screen.findByText(en.skills.notFound)).toBeTruthy();
  });
});

describe('achieveStep (progression logic)', () => {
  it('προχωράει στο επόμενο βήμα και μαρκάρει mastered στο τελευταίο', async () => {
    const skill = SEED_SKILLS.find((s) => s.name === 'Back Lever')!;
    const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === skill.id).sort(
      (a, b) => a.step_number - b.step_number,
    );
    expect(steps.length).toBeGreaterThan(1);

    // πρώτο βήμα → in_progress, current = δεύτερο
    await achieveStep(skill.id, steps[0]!.id, steps[0]!.target_value);
    let p = await getSkillProgress(skill.id);
    expect(p?.status).toBe('in_progress');
    expect(p?.current_step_id).toBe(steps[1]!.id);

    // υπόλοιπα → mastered
    for (const s of steps.slice(1)) {
      await achieveStep(skill.id, s.id, s.target_value);
    }
    p = await getSkillProgress(skill.id);
    expect(p?.status).toBe('mastered');
    expect(p?.mastered_at).toBeTruthy();
  });
});

describe('achieveStep — added_weight_kg (v13 difficulty enrichment)', () => {
  it('καταγράφει το βάρος όταν δίνεται', async () => {
    const skill = SEED_SKILLS.find((s) => s.name === 'Human Flag')!;
    const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === skill.id).sort(
      (a, b) => a.step_number - b.step_number,
    );
    await achieveStep(skill.id, steps[0]!.id, steps[0]!.target_value, 5);
    const completions = await getStepCompletions([steps[0]!.id]);
    expect(completions.get(steps[0]!.id)?.added_weight_kg).toBe(5);
  });

  it('χωρίς βάρος → added_weight_kg: null (bodyweight)', async () => {
    const skill = SEED_SKILLS.find((s) => s.name === 'One Arm Chin-up')!;
    const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === skill.id).sort(
      (a, b) => a.step_number - b.step_number,
    );
    await achieveStep(skill.id, steps[0]!.id, steps[0]!.target_value);
    const completions = await getStepCompletions([steps[0]!.id]);
    expect(completions.get(steps[0]!.id)?.added_weight_kg).toBeNull();
  });
});

describe('SkillDetailPage — επίτευξη βήματος', () => {
  const muscleUp = SEED_SKILLS.find((s) => s.name === 'Muscle Up')!;
  const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === muscleUp.id).sort(
    (a, b) => a.step_number - b.step_number,
  );

  it('γράφει την επίδοση και το πρόσθετο βάρος που έβαλες', async () => {
    renderAt(muscleUp.id);
    fireEvent.change(await screen.findByLabelText(/^Your result/), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Added weight (kg)'), { target: { value: '2,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark achieved' }));

    await screen.findByText(/\+ 2.5 kg/);
    const done = (await getStepCompletions([steps[0]!.id])).get(steps[0]!.id);
    expect(done).toMatchObject({ achieved_value: 7, added_weight_kg: 2.5 });
  });

  it('με άδεια πεδία γράφει τον στόχο, και στο επόμενο βήμα μετά από αποθήκευση', async () => {
    renderAt(muscleUp.id);
    await waitFor(() =>
      expect(screen.getByText(/^Current step:/).textContent).toContain(steps[1]!.name),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark achieved' }));

    await waitFor(async () => {
      const done = (await getStepCompletions([steps[1]!.id])).get(steps[1]!.id);
      expect(done).toMatchObject({
        achieved_value: steps[1]!.target_value,
        added_weight_kg: null,
      });
    });
  });
});

describe('SkillDetailPage — ορατή πρόοδος, undo και αναδιάταξη', () => {
  async function customSkill(name: string, steps: string[]) {
    const skill = await createSkill({ name });
    const rows = [];
    for (const stepName of steps) {
      rows.push(await addSkillStep(skill.id, { name: stepName, target_value: 10 }));
    }
    return { skill, steps: rows };
  }

  it('δείχνει πόσα σκαλιά έγιναν, το τρέχον και την τελευταία επίτευξη', async () => {
    const { skill, steps } = await customSkill('E2E Progress Skill', ['One', 'Two']);
    await achieveStep(skill.id, steps[0]!.id, steps[0]!.target_value);

    renderAt(skill.id);
    await waitFor(() => expect(screen.getByText('E2E Progress Skill')).toBeTruthy());
    expect(screen.getByText(/Current step:/)).toBeTruthy();
    expect(screen.getByText('1/2 steps done')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Last achieved:/)).toBeTruthy());
  });

  it('αναίρεση Mark achieved με ένα κουμπί (tombstone completion)', async () => {
    const { skill, steps } = await customSkill('E2E Undo Skill', ['Only step']);
    renderAt(skill.id);
    await waitFor(() => expect(screen.getByText('E2E Undo Skill')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Mark achieved' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo mark achieved' })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo mark achieved' }));

    await waitFor(async () => {
      expect((await getSkillStepStats()).get(skill.id)).toEqual({ total: 1, done: 0 });
    });
    expect(await getStepCompletions([steps[0]!.id])).toEqual(new Map());
    const raw = await db.user_skill_step_completions
      .where('user_id')
      .equals((await import('@/lib/db/session')).getCurrentUserId())
      .toArray();
    expect(raw.filter((r) => r.skill_step_id === steps[0]!.id).every((r) => r.deleted_at != null)).toBe(true);
  });

  it('αναδιατάσσει βήματα πάνω/κάτω και ξαναδένει τα prerequisites', async () => {
    const { skill, steps } = await customSkill('E2E Reorder Skill', ['A', 'B', 'C']);
    renderAt(skill.id);
    await chooseAction('A', 'Change order');
    fireEvent.click(await screen.findByRole('button', { name: 'Move A down' }));

    await waitFor(async () => {
      const rows = (await db.skill_steps.where('skill_id').equals(skill.id).toArray()).sort(
        (a, b) => a.step_number - b.step_number,
      );
      expect(rows.map((r) => r.name)).toEqual(['B', 'A', 'C']);
      expect(rows.map((r) => r.prerequisites)).toEqual([[], [rows[0]!.id], [rows[1]!.id]]);
    });
    expect(steps).toHaveLength(3);
  });
});

describe('SkillDetailPage — προβολή added_weight_kg στη σκάλα', () => {
  it('δείχνει το βάρος-στόχο ενός βήματος (π.χ. «Full X + 5 kg»)', async () => {
    const skill = SEED_SKILLS.find((s) => s.name === 'V-Sit')!;
    const steps = SEED_SKILL_STEPS.filter((s) => s.skill_id === skill.id).sort(
      (a, b) => a.step_number - b.step_number,
    );
    await db.skill_steps.update(steps[0]!.id, { added_weight_kg: 3 });

    renderAt(skill.id);
    await waitFor(() => expect(screen.getByText('V-Sit')).toBeTruthy());
    expect(screen.getAllByText(/\+ 3 kg/).length).toBeGreaterThan(0);
  });
});

describe('SkillDetailPage — βίντεο', () => {
  it('γίνεται σύνδεσμος μόνο μια διεύθυνση του web', async () => {
    const skill = await createSkill({ name: 'Video skill' });
    await addSkillStep(skill.id, { name: 'Καλό', benchmark_video_url: 'https://youtu.be/abc' });
    await addSkillStep(skill.id, { name: 'Κακό', benchmark_video_url: 'javascript:alert(1)' });
    renderAt(skill.id);
    await screen.findAllByText('Κακό');
    const links = screen.getAllByRole('link', { name: en.skills.watchBenchmark });
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://youtu.be/abc']);
  });
});
