import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n';
import el from '@/i18n/el.json';
import { SEED_ACTIVITIES } from './db/seeds';
import { inUserLanguage } from './activityName';

const run = SEED_ACTIVITIES.find((a) => a.key === 'run')!;
let before: string | undefined;

beforeAll(async () => {
  before = i18n.language;
  if (!i18n.isInitialized) await i18n.init({ lng: 'el', resources: { el: { translation: el } } });
  i18n.addResourceBundle('el', 'translation', el, true, true);
  await i18n.changeLanguage('el');
});

afterAll(async () => {
  if (before) await i18n.changeLanguage(before);
});

describe('inUserLanguage', () => {
  it('names every built-in activity in the language of the user', () => {
    expect(inUserLanguage(run).label).toBe('Τρέξιμο');
    for (const activity of SEED_ACTIVITIES) {
      expect(inUserLanguage(activity).label).toBe(el.activity[activity.key as keyof typeof el.activity]);
    }
  });

  it('keeps a name the user gave, even to a built-in one', () => {
    expect(inUserLanguage({ ...run, label: 'Trail' }).label).toBe('Trail');
  });

  it('leaves the user’s own activity alone, even with the same key', () => {
    expect(inUserLanguage({ ...run, id: 'own', user_id: 'u', label: 'Run' }).label).toBe('Run');
  });
});
