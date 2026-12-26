import { bootstrapDB } from '@/lib/db/bootstrap';
import { rebuildRecords } from '@/lib/db/prDatesMigration';
import { db } from '@/lib/db/schema';
import { mergeRows, type AnyRow, type AnyTable } from '@/lib/db/uniqueMerge';
import { detectLanguage } from '@/i18n';
import { demoRows, USER_ID } from './rows';

/** Από την αρχή σε κάθε άνοιγμα, με ημερομηνίες που τελειώνουν χθες. */
export async function plantDemo(): Promise<void> {
  await db.open();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((table) => table.clear())));
  await bootstrapDB();
  const rows = Object.entries(demoRows(new Date(), { language: detectLanguage() }));
  const tables = rows.map(([name]) => db.table(name));
  await db.transaction('rw', tables, async () => {
    for (const [name, list] of rows) {
      await mergeRows(name, db.table(name) as AnyTable, list as unknown as AnyRow[]);
    }
  });
  await rebuildRecords(USER_ID);
}
