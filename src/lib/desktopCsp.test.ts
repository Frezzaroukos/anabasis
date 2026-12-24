import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const API = 'https://anabasis.axonos.dev';

/** Η εφαρμογή υπολογιστή έχει τους κανόνες του site και επιπλέον μιλά με τον server. */
it('ο υπολογιστής έχει το CSP του serve.py', () => {
  const header = read('serve.py').match(/"Content-Security-Policy": ((?:"[^"]*"\s*)+)/)![1]!;
  const site = Object.fromEntries(
    header
      .replace(/"\s*"|"/g, '')
      .trim()
      .split(/;\s*/)
      .map((rule) => [rule.slice(0, rule.indexOf(' ')), rule.slice(rule.indexOf(' ') + 1)]),
  );
  const { csp } = JSON.parse(read('src-tauri/tauri.conf.json')).app.security;
  expect(csp).toEqual({
    ...site,
    'connect-src': `${site['connect-src']} ${API}`,
    'img-src': `${site['img-src']} ${API}`,
  });
});
