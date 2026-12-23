import { beforeEach, describe, expect, it } from 'vitest';
import type { KnownPerson } from '../api/types';
import { readFriends, writeFriends } from './friendsCache';
import { db } from './schema';

const person = (id: string, altitude: number): KnownPerson => ({
  account_id: id,
  username: id,
  display_name: null,
  avatar_url: null,
  bio: null,
  altitude_m: altitude,
  week_m: 0,
  streak_days: 0,
  longest_streak_days: 0,
  badges: [],
  ladders: [],
  friendship: 'friend',
});

beforeEach(() => db.friends_cache.clear());

describe('φίλοι στη συσκευή', () => {
  it('κρατά μόνο την τελευταία απάντηση, από τον ψηλότερο', async () => {
    await writeFriends([person('old', 9000)]);
    await writeFriends([person('low', 10), person('high', 900)]);
    expect((await readFriends()).map((p) => p.username)).toEqual(['high', 'low']);
    await writeFriends([]);
    expect(await readFriends()).toEqual([]);
  });

  it('αγνοεί γραμμές από παλιότερη έκδοση', async () => {
    const legacy = { account_id: 'x', direction: 'friend', level: 3, badges: '[]' };
    await db.friends_cache.put(legacy as unknown as KnownPerson);
    expect(await readFriends()).toEqual([]);
  });
});
