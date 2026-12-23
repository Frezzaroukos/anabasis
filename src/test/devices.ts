/**
 * Ένα cloud στη μνήμη και συσκευές που μπαινοβγαίνουν, για σενάρια με πραγματική
 * σειρά γεγονότων. Η βάση είναι μία, οπότε «άλλη συσκευή» σημαίνει ότι η πρώτη
 * κλείνει (`parkDevice`) ή χάνεται (`freshDevice`).
 */
import { afterEach, beforeEach, vi } from 'vitest';
import * as auth from '../lib/api/auth';
import type { Account } from '../lib/api/types';
import { bootstrapDB } from '../lib/db/bootstrap';
import { db } from '../lib/db/schema';
import { resetSession } from '../lib/db/session';
import { createMemoryStorage, FakeServer } from './fakeServer';

const PASSWORD = 'password-1';

export const login = async (email: string): Promise<Account> =>
  (await auth.login(email, PASSWORD)).account;
export const signup = async (email: string): Promise<Account> =>
  (await auth.signup(email, PASSWORD)).account;

/** Καινούργια (ή καθαρισμένη) συσκευή: άδεια βάση, άδειο localStorage. */
export async function freshDevice(): Promise<void> {
  await Promise.all(db.tables.map((t) => t.clear()));
  vi.stubGlobal('localStorage', createMemoryStorage());
  resetSession();
  await bootstrapDB();
}

/** Κλείνει τη συσκευή. Επιστρέφει το πώς ανοίγει ξανά, όπως ακριβώς ήταν. */
export async function parkDevice(): Promise<() => Promise<void>> {
  const rows = await Promise.all(db.tables.map((t) => t.toArray()));
  const storage = localStorage;
  return async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    await Promise.all(db.tables.map((t, i) => t.bulkAdd(rows[i]!)));
    vi.stubGlobal('localStorage', storage);
    await bootstrapDB();
  };
}

/** Καλείται μία φορά στην αρχή του αρχείου: κάθε δοκιμή ξεκινά με άδειο cloud και συσκευή. */
export function startCloud(): { server: FakeServer } {
  const originalLocation = window.location;
  const cloud = { server: new FakeServer() };

  beforeEach(async () => {
    cloud.server = new FakeServer();
    cloud.server.install();
    // @ts-expect-error -- το logout φορτώνει νέα σελίδα· το jsdom δεν το υποστηρίζει
    delete window.location;
    window.location = { ...originalLocation, assign: vi.fn() } as unknown as Location;
    await freshDevice();
  });

  afterEach(() => {
    window.location = originalLocation;
    vi.unstubAllGlobals();
  });

  return cloud;
}
