import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, mix, toRgb, type Hsl, type Rgb } from './contrast';
import { ACCENTS, SURFACES, accentTokens } from './theme';

/**
 * Φρουρός αναγνωσιμότητας (WCAG 2.2 AA) για τα χρώματα του θέματος. Οι τιμές διαβάζονται
 * από το globals.css, οπότε όποια αλλαγή χρώματος πέσει κάτω από το όριο κόβεται εδώ.
 */
const AA = 4.5;
const stylesheet = readFileSync(resolve(process.cwd(), 'src/styles/globals.css'), 'utf8');

function tokensOf(selector: string): Record<string, Hsl> {
  const block = stylesheet.slice(stylesheet.indexOf(selector));
  const body = block.slice(0, block.indexOf('\n  }'));
  return Object.fromEntries(
    [...body.matchAll(/--([a-z0-9-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/g)].map((m) => [
      m[1],
      [Number(m[2]), Number(m[3]), Number(m[4])],
    ]),
  );
}

const tokens = { light: tokensOf(':root {'), dark: tokensOf('.dark {') };
const THEMES = ['light', 'dark'] as const;

const ratio = (a: Hsl, b: Hsl) => contrast(toRgb(a), toRgb(b));
const onTint = (text: Hsl, tint: Hsl, card: Rgb, alpha: number) =>
  contrast(toRgb(text), mix(toRgb(tint), card, alpha));

it('ο υπολογισμός δίνει τις γνωστές τιμές της WCAG', () => {
  expect(ratio([0, 0, 0], [0, 0, 100])).toBeCloseTo(21, 5);
  // #767676 σε λευκό: το πιο ανοιχτό γκρι που περνά.
  expect(contrast([118 / 255, 118 / 255, 118 / 255], [1, 1, 1])).toBeCloseTo(4.54, 2);
  expect(toRgb([264, 85, 58]).map((c) => Math.round(c * 255))).toEqual([130, 57, 239]);
});

describe.each(THEMES)('%s: χρώματα του globals.css', (theme) => {
  const t = tokens[theme];

  it.each([
    ['foreground', 'background'],
    ['foreground', 'card'],
    ['muted-foreground', 'background'],
    ['muted-foreground', 'card'],
    ['muted-foreground', 'elevated'],
    ['primary-text', 'background'],
    ['primary-text', 'card'],
    ['primary-text', 'elevated'],
    ['destructive-text', 'background'],
    ['destructive-text', 'card'],
    ['destructive-text', 'elevated'],
    ['gold-strong', 'background'],
    ['gold-strong', 'card'],
    ['gold-strong', 'elevated'],
    ['cat-push', 'card'],
    ['cat-pull', 'card'],
    ['cat-legs', 'card'],
    ['cat-core', 'card'],
    ['cat-mixed', 'card'],
    ['primary-foreground', 'primary'],
    ['destructive-foreground', 'destructive'],
  ])('%s πάνω σε %s', (text, surface) => {
    expect(ratio(t[text]!, t[surface]!)).toBeGreaterThanOrEqual(AA);
  });

  it.each(['cat-push', 'cat-pull', 'cat-legs', 'cat-core', 'cat-mixed'])(
    'ετικέτα %s πάνω στο αχνό χρώμα της',
    (cat) => {
      expect(onTint(t[cat]!, t[cat]!, toRgb(t.card!), 0.12)).toBeGreaterThanOrEqual(AA);
    },
  );

  it('μήνυμα σφάλματος πάνω στο αχνό κόκκινο', () => {
    const red = t['destructive-text']!;
    expect(onTint(red, t.destructive!, toRgb(t.card!), 0.1)).toBeGreaterThanOrEqual(AA);
    expect(onTint(red, t.destructive!, toRgb(t.elevated!), 0.1)).toBeGreaterThanOrEqual(AA);
  });

  it('τα φόντα που ξέρει το theme.ts είναι αυτά του stylesheet', () => {
    expect(SURFACES[theme].card).toEqual(t.card);
    expect(SURFACES[theme].elevated).toEqual(t.elevated);
  });

  it('το προεπιλεγμένο accent είναι ίδιο πριν και μετά τη JavaScript', () => {
    const accent = accentTokens(ACCENTS.find((a) => a.key === 'violet')![theme], theme);
    expect([accent.fill, accent.text, accent.onFill]).toEqual([
      t.primary,
      t['primary-text'],
      t['primary-foreground'],
    ]);
  });
});

describe.each(THEMES)('%s: κάθε χρώμα που μπορεί να διαλέξει ο χρήστης', (theme) => {
  const card = toRgb(SURFACES[theme].card);
  const custom: [string, Hsl][] = [
    ['μαύρο', [0, 0, 0]],
    ['λευκό', [0, 0, 100]],
    ['κίτρινο', [60, 100, 50]],
    ['σκούρο μπλε', [240, 100, 20]],
    ['μεσαίο γκρι', [0, 0, 47]],
  ];

  it.each([...ACCENTS.map((a): [string, Hsl] => [a.label, a[theme]]), ...custom])(
    '%s',
    (_name, base) => {
      const { fill, text, onFill } = accentTokens(base, theme);
      expect(contrast(toRgb(fill), card)).toBeGreaterThanOrEqual(3);
      expect(ratio(text, SURFACES[theme].card)).toBeGreaterThanOrEqual(AA);
      expect(ratio(text, SURFACES[theme].elevated)).toBeGreaterThanOrEqual(AA);
      expect(onTint(text, fill, card, 0.1)).toBeGreaterThanOrEqual(AA);
      expect(ratio(onFill, fill)).toBeGreaterThanOrEqual(AA);
      expect(onTint(onFill, fill, card, 0.95)).toBeGreaterThanOrEqual(AA);
    },
  );

  it('τα έτοιμα χρώματα μένουν όπως σχεδιάστηκαν', () => {
    for (const a of ACCENTS) expect(accentTokens(a[theme], theme).fill).toEqual(a[theme]);
  });
});
