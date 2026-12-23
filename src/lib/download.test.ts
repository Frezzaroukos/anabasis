import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { downloadText } from './download';

const saved: string[] = [];
const phone = { standalone: true, canShare: () => true, share: vi.fn() };

beforeEach(() => {
  saved.length = 0;
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('κατεβάζει το αρχείο με το όνομά του', async () => {
  expect(await downloadText('{}', 'a.json')).toBe(true);
  expect(saved).toEqual(['a.json']);
});

it('στην αρχική οθόνη του iPhone ανοίγει το μενού κοινοποίησης με το ίδιο αρχείο', async () => {
  phone.share = vi.fn(async () => {});
  vi.stubGlobal('navigator', phone);
  expect(await downloadText('a,b', 'σετ.csv', 'text/csv')).toBe(true);

  const { files } = phone.share.mock.calls[0]![0] as { files: File[] };
  expect(files.map((file) => [file.name, file.type])).toEqual([['σετ.csv', 'text/csv']]);
  expect(saved).toEqual([]);
});

it('αν ο χρήστης κλείσει το μενού, δεν λέει ότι αποθηκεύτηκε', async () => {
  phone.share = vi.fn(async () => Promise.reject(new DOMException('', 'AbortError')));
  vi.stubGlobal('navigator', phone);
  expect(await downloadText('{}', 'a.json')).toBe(false);
  expect(saved).toEqual([]);
});

it('αν το iPhone δεν δεχτεί την κοινοποίηση, μένει η λήψη', async () => {
  phone.share = vi.fn(async () => Promise.reject(new DOMException('', 'NotAllowedError')));
  vi.stubGlobal('navigator', phone);
  expect(await downloadText('{}', 'a.json')).toBe(true);
  expect(saved).toEqual(['a.json']);
});
