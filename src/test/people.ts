import type { Account, KnownPerson, MyProfile } from '@/lib/api/types';

/** Άνθρωποι για tests· κανένα πεδίο δεν είναι πραγματικό. */
export const person = (id: string, over: Partial<KnownPerson> = {}): KnownPerson => ({
  account_id: id,
  username: id,
  display_name: null,
  avatar_url: null,
  bio: null,
  altitude_m: 100,
  week_m: 0,
  streak_days: 0,
  longest_streak_days: 0,
  badges: [],
  ladders: [],
  friendship: 'friend',
  ...over,
});

export const myProfile = (over: Partial<MyProfile> = {}): MyProfile => ({
  username: 'me_',
  display_name: 'Me',
  avatar_url: null,
  bio: null,
  share_profile: false,
  friends_count: 0,
  incoming_count: 0,
  outgoing_count: 0,
  moderation: null,
  ...over,
});

/** Συνδεδεμένος με αυτόν τον λογαριασμό, ή αποσυνδεδεμένος. */
export function signedInAs(account: Account | null): void {
  if (account) localStorage.setItem('anabasis.auth', JSON.stringify({ token: 't', account }));
  else localStorage.removeItem('anabasis.auth');
  globalThis.dispatchEvent(new Event('anabasis:auth-changed'));
}
