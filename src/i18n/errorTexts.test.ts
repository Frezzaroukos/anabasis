import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import en from './en.json';

/**
 * Κάθε κωδικός σφάλματος που μπορεί να δει ο χρήστης έχει δικό του μήνυμα. Χωρίς αυτό
 * έβλεπε «κάτι πήγε στραβά» για ένα username που απλώς ήταν πιασμένο.
 */
const SERVER = resolve(process.cwd(), 'server/src');

/** Μόνο από λάθος του κώδικα ή στη Διαχείριση· το γενικό μήνυμα φτάνει. */
const NEVER_SHOWN = new Set([
  'admin_code_not_set',
  'bad_code',
  'current_session',
  'forbidden',
  'internal',
  'invalid_cursor',
  'invalid_json',
  'invalid_note',
  'invalid_payload',
  'invalid_plan',
  'invalid_reason',
  'invalid_row',
  'invalid_signature',
  'invalid_status',
  'missing_event_id',
  'payload_too_large',
  'quota_exceeded',
  'row_too_large',
  'self_disable',
  'unauthorized',
  'unknown_table',
  'wrong_user',
]);

it('κάθε σφάλμα του server έχει κείμενο για άνθρωπο', () => {
  const source = readdirSync(SERVER)
    .map((file) => readFileSync(resolve(SERVER, file), 'utf8'))
    .join('\n');
  const codes = [
    ...source.matchAll(/(?:bad_request|conflict|new)\(\s*(?:StatusCode::\w+,\s*)?"([a-z_]+)"/g),
  ].map((match) => match[1]!);
  expect(codes.length).toBeGreaterThan(30);
  const missing = codes.filter((code) => !(code in en.errors) && !NEVER_SHOWN.has(code));
  expect(missing).toEqual([]);
});
