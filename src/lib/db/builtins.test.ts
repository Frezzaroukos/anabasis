import { expect, it } from 'vitest';
import { isBuiltinId, loadSeeds } from './builtins';

it('αναγνωρίζει κάθε έτοιμη γραμμή από το id της, και καμία του χρήστη', async () => {
  const ids = Object.values(await loadSeeds()).flatMap((rows) => rows.map((row) => row.id));
  expect(ids.length).toBeGreaterThan(100);
  expect(ids.filter((id) => !isBuiltinId(id))).toEqual([]);
  for (const id of [crypto.randomUUID(), 'local-user-00000-0000-4000-8000-000000000001', '', null]) {
    expect(isBuiltinId(id)).toBe(false);
  }
});
