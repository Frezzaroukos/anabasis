import { ApiError } from '@/lib/api/client';
import type { KnownPerson, MyProfile } from '@/lib/api/types';
import { detectLanguage } from '@/i18n';

/** Η παρέα του παραδείγματος: όλοι στο ίδιο βουνό με τη Νίκη. */
function friends(): KnownPerson[] {
  const greek = detectLanguage() === 'el';
  const person = (id: number, name: string, username: string, rest: Partial<KnownPerson>) => ({
    account_id: `demo-friend-${id}`,
    username,
    display_name: name,
    avatar_url: null,
    bio: null,
    altitude_m: 0,
    week_m: 0,
    streak_days: 0,
    longest_streak_days: 9,
    badges: ['first-ascent', 'ten-sessions'],
    ladders: [],
    friendship: 'friend' as const,
    ...rest,
  });
  return [
    person(1, greek ? 'Μάριος' : 'Marius', 'marius', {
      altitude_m: 1184,
      week_m: 64,
      streak_days: 3,
      badges: ['first-ascent', 'week-streak', 'ten-sessions', 'record-breaker', 'first-skill'],
      ladders: [{ skill: 1, done: 5, total: 5 }, { skill: 2, done: 1, total: 5 }],
    }),
    person(2, greek ? 'Ελένη' : 'Ellen', 'ellen', {
      altitude_m: 655,
      week_m: 92,
      streak_days: 2,
      ladders: [{ skill: 3, done: 2, total: 5 }],
    }),
    person(3, greek ? 'Σταύρος' : 'Steve', 'steve', { altitude_m: 248, week_m: 31, badges: ['first-ascent'] }),
  ];
}

const profile = (): MyProfile => ({
  username: 'niki',
  display_name: detectLanguage() === 'el' ? 'Νίκη' : 'Nicky',
  avatar_url: null,
  bio: null,
  share_profile: false,
  friends_count: friends().length,
  incoming_count: 0,
  outgoing_count: 0,
  moderation: null,
});

const READS: Record<string, () => unknown> = {
  '/social/me': profile,
  '/social/friends': friends,
  '/social/blocks': () => [],
  '/social/search': () => [],
};

/** Απαντά στη θέση του server. Ό,τι θα άλλαζε κάτι εκεί θέλει αληθινό λογαριασμό. */
export function answerDemo(path: string, method: 'GET' | 'POST'): unknown {
  const [name = ''] = path.split('?');
  if (name === '/social/stats') return {};
  const read = method === 'GET' ? READS[name] : undefined;
  if (read) return read();
  const username = method === 'GET' && /^\/social\/user\/(.+)$/.exec(name)?.[1];
  const known = username && friends().find((p) => p.username === username);
  if (known) return known;
  throw new ApiError(403, 'demo', name);
}
