import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { api, ApiError, readStoredAuth, updateStoredAccount } from '@/lib/api/client';
import type { KnownPerson, Ladder, Person, PublishedStats } from '@/lib/api/types';
import { earnedBadges } from '@/lib/ascent';
import { getAscent } from '@/lib/db/ascent';
import { readFriends, writeFriends } from '@/lib/db/friendsCache';
import { getSkillStepStats } from '@/lib/db/queries';

const BUILTIN_SKILL = /^sk-0{8}-0000-4000-8000-0*(\d{1,2})$/;

/** Μόνο οι έτοιμες σκάλες: τις ξέρουν όλοι, και καμία δεν έχει κείμενο του χρήστη. */
async function myLadders(): Promise<Ladder[]> {
  return [...(await getSkillStepStats())].flatMap(([id, { done, total }]) => {
    const skill = Number(BUILTIN_SKILL.exec(id)?.[1] ?? 0);
    return skill > 0 && done > 0 && total > 0 ? [{ skill, done, total }] : [];
  });
}

export async function myStats(): Promise<PublishedStats> {
  const [ascent, ladders] = await Promise.all([getAscent(), myLadders()]);
  return {
    xp: ascent.points,
    week_xp: ascent.weekPoints,
    streak_days: ascent.streakDays,
    longest_streak_days: ascent.longestStreakDays,
    badges: earnedBadges(ascent),
    ladders,
  };
}

let published = '';

/** Στέλνει τα σύνολά μου, αν άλλαξαν από την τελευταία φορά. */
export async function publishStats(): Promise<void> {
  const stats = await myStats();
  const key = JSON.stringify([readStoredAuth()?.account.id, stats]);
  if (key === published) return;
  await api.publishStats(stats);
  published = key;
}

/** Μετά από sync: οι φίλοι βλέπουν την προπόνηση χωρίς να ανοίξω εγώ τους φίλους. */
export async function publishIfFollowed(): Promise<void> {
  if ((await readFriends()).some((p) => p.friendship === 'friend')) await publishStats();
}

/** Φέρνει τους φίλους στη συσκευή. Όσες οθόνες τους δείχνουν ενημερώνονται μόνες τους. */
export async function refreshFriends(): Promise<void> {
  await publishStats().catch(() => {});
  const people = await api.friends();
  await writeFriends(people);
  const account = readStoredAuth()?.account;
  const waiting = people.filter((p) => p.friendship === 'in').length;
  if (account && account.friend_requests !== waiting) {
    updateStoredAccount({ ...account, friend_requests: waiting });
  }
}

/** `undefined` όσο διαβάζεται η συσκευή. Ζητά και τα πιο πρόσφατα από τον server. */
export function useFriends(): KnownPerson[] | undefined {
  useEffect(() => {
    refreshFriends().catch(() => {
      /* χωρίς σύνδεση μένουν όσα ξέρει η συσκευή */
    });
  }, []);
  return useLiveQuery(() => readFriends(), []);
}

/**
 * Κάνει κάτι σε έναν φίλο και ξαναφέρνει τη λίστα. Επιστρέφει τον κωδικό του σφάλματος
 * ή `null` αν πέτυχε.
 */
export async function act(action: () => Promise<unknown>): Promise<string | null> {
  try {
    await action();
    await refreshFriends().catch(() => {});
    return null;
  } catch (err) {
    return err instanceof ApiError ? err.code : 'network';
  }
}

/** Όπως τον λένε, αλλιώς το username του. */
export const nameOf = (
  p: Pick<Person, 'display_name' | 'username'>,
  fallback: string,
): string => p.display_name ?? (p.username ? `@${p.username}` : fallback);
