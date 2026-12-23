import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n';
import el from '@/i18n/el.json';
import { SEED_ACTIVITIES } from './db/seeds';
import type { Activity } from './db/types';
import { activityInTitle, inUserLanguage } from './activityName';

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

describe('activityInTitle', () => {
  const custom = (label: string, patch: Partial<Activity> = {}): Activity => ({
    ...run,
    id: label,
    key: `custom-${label}`,
    label,
    user_id: 'u',
    ...patch,
  });
  const kind = (title: string, own: Activity[] = []) =>
    activityInTitle(title, [...SEED_ACTIVITIES.map(inUserLanguage), ...own])?.key;

  it('finds the activity at the start of the title, however it is written', () => {
    expect(kind('τρεξιμο')).toBe('run');
    expect(kind('ΤΡΕΞΙΜΟ 5 χλμ')).toBe('run');
    expect(kind('run')).toBe('run');
    expect(kind('Basketball με φίλους')).toBe('basketball');
  });

  it('does not guess from a word further on, or from part of a word', () => {
    expect(kind('Πόδια μετά το τρέξιμο')).toBeUndefined();
    expect(kind('Running late, push A')).toBeUndefined();
    expect(kind('Άλλο ένα upper')).toBeUndefined();
    expect(kind('Άλλο')).toBe('other');
    expect(kind('!!!')).toBeUndefined();
  });

  it('prefers the more specific name and skips archived ones', () => {
    const own = [custom('Τρέξιμο βουνό'), custom('Πυγμαχία', { is_archived: true })];
    expect(kind('Τρέξιμο βουνό με Νίκο', own)).toBe('custom-Τρέξιμο βουνό');
    expect(kind('Πυγμαχία', own)).toBeUndefined();
  });
});
