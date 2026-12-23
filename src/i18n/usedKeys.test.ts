import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import el from './el.json';
import en from './en.json';

/** Κάθε κείμενο που ζητά ο κώδικας υπάρχει. Χωρίς αυτό, στην οθόνη έγραφε «progress.change». */
const SRC = resolve(process.cwd(), 'src');
const source = readdirSync(SRC, { recursive: true })
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
  .map((file) => readFileSync(resolve(SRC, file), 'utf8'))
  .join('\n');
const used = new Set(
  [...source.matchAll(/(?:\bt\(\s*|[kK]ey[a-zA-Z]*[:=]\s*\{?)'([a-z][\w]*(?:\.\w+)+)'/g)].map((m) => m[1]!),
);

const has = (texts: unknown, key: string): boolean =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], texts) !== undefined;

describe.each([['el', el], ['en', en]] as const)('κείμενα στα %s', (_language, texts) => {
  it('δεν λείπει κανένα', () => {
    expect(used.size).toBeGreaterThan(500);
    const missing = [...used].filter((key) => !has(texts, key) && !has(texts, `${key}_other`));
    expect(missing).toEqual([]);
  });
});
