import { describe, expect, it } from 'vitest';
import el from '@/i18n/el.json';
import { HUBS, hubOf, hubWithPage, SETTINGS_PAGE } from './navItems';

const labelOf = (key: string) => (el as unknown as Record<string, Record<string, string>>)[key.split('.')[0]!]?.[key.split('.')[1]!];

describe('χώροι της εφαρμογής', () => {
  it('τέσσερις, όσοι χωρούν στο κινητό γύρω από το «+»', () => {
    expect(HUBS.map((hub) => hub.to)).toEqual(['/', '/calendar', '/progress', '/me']);
  });

  it('κάθε σελίδα ανήκει σε έναν χώρο, με όνομα και στα ελληνικά', () => {
    const pages = [...HUBS.flatMap((hub) => hub.pages), SETTINGS_PAGE];
    expect(new Set(pages.map((p) => p.to)).size).toBe(pages.length);
    for (const page of [...HUBS, ...pages]) expect(labelOf(page.labelKey)).toBeTruthy();
    for (const hub of HUBS) {
      for (const page of hub.pages) expect(hubOf(page.to)).toBe(hub);
    }
  });

  it('μια σελίδα βάθους ανάβει το tab του χώρου της χωρίς να δείχνει τους τίτλους του', () => {
    for (const [path, hub] of [
      ['/history/w1', '/calendar'],
      ['/exercises/ex-1', '/progress'],
      ['/settings/account', '/me'],
      ['/u/niki', '/me'],
    ] as const) {
      expect(hubOf(path)?.to).toBe(hub);
      expect(hubWithPage(path)).toBeUndefined();
    }
    expect(hubWithPage('/skills/')?.to).toBe('/progress');
  });

  it('όμοια ονόματα δεν μπερδεύονται', () => {
    expect(hubOf('/mean')).toBeUndefined();
    expect(hubOf('/goalsx')).toBeUndefined();
  });
});
