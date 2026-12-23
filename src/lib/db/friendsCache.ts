/**
 * Οι φίλοι όπως τους έδωσε τελευταία ο server. Οι οθόνες διαβάζουν πάντα από εδώ, άρα
 * ανοίγουν αμέσως και χωρίς σύνδεση. Δεν συγχρονίζεται ποτέ.
 */
import type { KnownPerson } from '../api/types';
import { db } from './schema';

export async function writeFriends(people: KnownPerson[]): Promise<void> {
  await db.transaction('rw', db.friends_cache, async () => {
    await db.friends_cache.clear();
    await db.friends_cache.bulkPut(people);
  });
}

export async function readFriends(): Promise<KnownPerson[]> {
  const rows = await db.friends_cache.toArray();
  // Παλιότερες εκδόσεις κρατούσαν άλλη μορφή, χωρίς αυτό το πεδίο.
  return rows.filter((p) => p.friendship !== undefined).sort((a, b) => b.altitude_m - a.altitude_m);
}
