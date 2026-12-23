import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, readStoredAuth } from '@/lib/api/client';
import { readFriends, writeFriends } from '@/lib/db/friendsCache';
import { achieveStep, endWorkout, startWorkout } from '@/lib/db/queries';
import { db } from '@/lib/db/schema';
import { SEED_SKILLS, SEED_SKILL_STEPS } from '@/lib/db/seeds';
import { setCurrentUserId } from '@/lib/db/session';
import { createMemoryStorage } from '@/test/fakeServer';
import { person, signedInAs } from '@/test/people';
import { testAccount } from '@/test/render';
import { act, myStats, nameOf, publishIfFollowed, publishStats, refreshFriends } from './friends';
import { sidesteps } from './sidesteps';

let n = 0;
beforeEach(async () => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  // Νέος χρήστης κάθε φορά: το «τι έστειλα τελευταία» κρατιέται όσο ζει η εφαρμογή.
  const id = `friends-${(n += 1)}`;
  setCurrentUserId(id);
  signedInAs(testAccount({ id }));
  await db.friends_cache.clear();
  await db.skills.bulkPut(SEED_SKILLS);
  await db.skill_steps.bulkPut(SEED_SKILL_STEPS);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('τι βλέπουν οι φίλοι μου', () => {
  it('σύνολα και σκαλιά, χωρίς κανένα κείμενό μου', async () => {
    const w = await startWorkout('strength', undefined, null, null, 'ιδιωτικό όνομα');
    await endWorkout(w.id);
    const lever = SEED_SKILLS.find((s) => s.name === 'Front Lever')!;
    const [first] = SEED_SKILL_STEPS.filter((s) => s.skill_id === lever.id);
    await achieveStep(lever.id, first!.id, first!.target_value);

    const stats = await myStats();
    expect(stats.xp).toBe(140);
    expect(stats.week_xp).toBe(140);
    expect(stats.badges).toEqual(['first-ascent']);
    expect(stats.ladders).toEqual([{ skill: 2, done: 1, total: 5 }]);
    expect(JSON.stringify(stats)).not.toContain('ιδιωτικό');
  });

  it('στέλνονται μόνο όταν αλλάξουν, και μόνο αν με βλέπει κάποιος', async () => {
    const send = vi.spyOn(api, 'publishStats').mockResolvedValue({});
    await writeFriends([person('asked', { friendship: 'out' })]);
    await publishIfFollowed();
    expect(send).not.toHaveBeenCalled();

    await writeFriends([person('friend')]);
    await publishIfFollowed();
    await publishStats();
    expect(send).toHaveBeenCalledTimes(1);

    const w = await startWorkout('strength');
    await endWorkout(w.id);
    await publishIfFollowed();
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('φίλοι από τον server', () => {
  beforeEach(() => {
    vi.spyOn(api, 'publishStats').mockResolvedValue({});
  });

  it('μένουν στη συσκευή και μετρούν τα αιτήματα που περιμένουν', async () => {
    vi.spyOn(api, 'friends').mockResolvedValue([
      person('a', { friendship: 'in' }),
      person('b', { altitude_m: 900 }),
    ]);
    await refreshFriends();
    expect((await readFriends()).map((p) => p.account_id)).toEqual(['b', 'a']);
    expect(readStoredAuth()?.account.friend_requests).toBe(1);
  });

  it('χωρίς σύνδεση μένουν οι τελευταίοι που ξέρουμε', async () => {
    await writeFriends([person('a')]);
    vi.spyOn(api, 'friends').mockRejectedValue(new Error('offline'));
    await expect(refreshFriends()).rejects.toThrow();
    expect(await readFriends()).toHaveLength(1);
  });

  it('κάθε ενέργεια λέει τον λόγο αν δεν πέτυχε', async () => {
    vi.spyOn(api, 'friends').mockResolvedValue([]);
    expect(await act(() => Promise.resolve())).toBeNull();
    expect(await act(() => Promise.reject(new ApiError(409, 'already_friends', '')))).toBe(
      'already_friends',
    );
    expect(await act(() => Promise.reject(new TypeError('x')))).toBe('network');
  });
});

it('όνομα, αλλιώς username, αλλιώς κάτι που διαβάζεται', () => {
  expect(nameOf({ display_name: 'Νίκη', username: 'niki' }, '—')).toBe('Νίκη');
  expect(nameOf({ display_name: null, username: 'niki' }, '—')).toBe('@niki');
  expect(nameOf({ display_name: null, username: null }, '—')).toBe('—');
});

describe('πρόσωπα στο ίδιο βουνό', () => {
  it('όσοι είναι κοντά παραμερίζουν ώσπου να μη σκεπάζονται', () => {
    const at = Array.from({ length: 9 }, (_, i) => ({ x: 150 + i, y: 100 + i * 2 }));
    const steps = sidesteps(at, 500);
    const placed = at.map((p, i) => ({ x: p.x + steps[i]!, y: p.y }));
    for (const [i, a] of placed.entries()) {
      for (const b of placed.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(38);
      }
    }
  });

  it('όσοι είναι μακριά μένουν ακριβώς πάνω στη διαδρομή', () => {
    const steps = sidesteps([{ x: 40, y: 40 }, { x: 200, y: 200 }], 350);
    expect(steps.every((dx) => dx === 0)).toBe(true);
  });

  it('στην αρχή του βουνού κανείς δεν βγαίνει από την εικόνα, όσοι κι αν είναι', () => {
    const at = Array.from({ length: 30 }, () => ({ x: 0, y: 280 }));
    for (const x of sidesteps(at, 280)) {
      expect(x).toBeGreaterThanOrEqual(19);
      expect(x).toBeLessThanOrEqual(280 - 19);
    }
  });
});
