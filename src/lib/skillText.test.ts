import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n';
import el from '@/i18n/el.json';
import en from '@/i18n/en.json';
import { SEED_SKILLS, SEED_SKILL_STEPS } from './db/seeds';
import { skillText, skillUnit } from './skillText';

describe('texts of the built-in skills', () => {
  let previous: string | undefined;
  beforeAll(async () => {
    previous = i18n.language;
    if (!i18n.isInitialized) await i18n.init({ lng: 'el', resources: {} });
    i18n.addResourceBundle('el', 'translation', el, true, true);
    i18n.addResourceBundle('en', 'translation', en, true, true);
    await i18n.changeLanguage('el');
  });
  afterAll(async () => {
    if (previous) await i18n.changeLanguage(previous);
  });

  it('are all in Greek for a Greek user', () => {
    const texts = [
      ...SEED_SKILLS.flatMap((skill) => [skill.description, skill.ultimate_goal]),
      ...SEED_SKILL_STEPS.map((step) => step.description),
    ];
    expect(texts.length).toBeGreaterThan(50);
    expect(texts.filter((text) => !/[α-ωά-ώ]/i.test(skillText(text)))).toEqual([]);
  });

  it('leave alone what the user wrote', () => {
    expect(skillText('My own cue')).toBe('My own cue');
    expect(skillUnit('laps')).toBe('laps');
  });

  it('stay as they are in English', async () => {
    expect(skillUnit('sec')).toBe('δευτ');
    await i18n.changeLanguage('en');
    expect(skillText('One leg extended')).toBe('One leg extended');
    expect(skillUnit('sec')).toBe('sec');
  });
});
