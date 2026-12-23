import { describe, expect, it } from 'vitest';
import { countAccounts, filterUsers, formatBytes, formatUptime } from './utils';
import type { AccessLevel, AdminUser } from '@/lib/api/types';

describe('formatBytes', () => {
  it('δείχνει bytes κάτω από 1024', () => {
    expect(formatBytes(512)).toBe('512 B');
  });

  it('γυρίζει σε KB/MB/GB όπως ταιριάζει', () => {
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.0 GB');
  });
});

describe('formatUptime', () => {
  it('δείχνει μέρες+ώρες όταν υπάρχουν μέρες', () => {
    expect(formatUptime(2 * 86400 + 4 * 3600)).toBe('2d 4h');
  });

  it('δείχνει ώρες+λεπτά κάτω από μέρα', () => {
    expect(formatUptime(3 * 3600 + 15 * 60)).toBe('3h 15m');
  });

  it('δείχνει μόνο λεπτά κάτω από ώρα', () => {
    expect(formatUptime(42 * 60)).toBe('42m');
  });

  it('δείχνει δευτερόλεπτα κάτω από λεπτό', () => {
    expect(formatUptime(30)).toBe('30s');
  });
});

const user = (over: Partial<AdminUser>): AdminUser => ({
  id: over.email ?? 'id',
  email: 'a@example.com',
  role: 'user',
  disabled: false,
  created_at: '2026-01-01T00:00:00Z',
  last_sync_at: null,
  row_count: 0,
  sessions: 0,
  auth_provider: null,
  password_set: true,
  plan: 'free',
  plan_expires_at: null,
  plan_source: null,
  plan_active: false,
  access: access('trial'),
  ...over,
});
const access = (level: AccessLevel) => ({ allowed: level !== 'expired', level, until: null });

const USERS: AdminUser[] = [
  user({ email: 'owner@gmail.com', role: 'admin', access: access('admin') }),
  user({ email: 'friend@proton.me' }),
  user({ email: 'banned@gmail.com', disabled: true }),
  user({ email: 'paid@example.com', access: access('pro'), plan_source: 'stripe' }),
  user({ email: 'gift@example.com', access: access('lifetime'), plan_source: 'admin' }),
  user({ email: 'late@example.com', access: access('expired') }),
];

describe('filterUsers', () => {
  it('χωρίς query/φίλτρο επιστρέφει τα πάντα', () => {
    expect(filterUsers(USERS, '', 'all')).toHaveLength(6);
  });

  it('ταιριάζει substring στο email χωρίς πεζά/κεφαλαία', () => {
    expect(filterUsers(USERS, 'GMAIL', 'all').map((u) => u.email)).toEqual([
      'owner@gmail.com',
      'banned@gmail.com',
    ]);
  });

  it('αγνοεί κενά γύρω από το query', () => {
    expect(filterUsers(USERS, '  proton  ', 'all')).toHaveLength(1);
  });

  it('φιλτράρει ανά πρόσβαση· όποιος απενεργοποιήθηκε μετρά μόνο εκεί', () => {
    const emails = (filter: Parameters<typeof filterUsers>[2]) =>
      filterUsers(USERS, '', filter).map((u) => u.email);
    expect(emails('trial')).toEqual(['friend@proton.me']);
    expect(emails('plan')).toEqual(['paid@example.com', 'gift@example.com']);
    expect(emails('expired')).toEqual(['late@example.com']);
    expect(emails('disabled')).toEqual(['banned@gmail.com']);
    expect(countAccounts(USERS)).toEqual({ all: 6, trial: 1, plan: 2, paid: 1, expired: 1, disabled: 1 });
  });

  it('συνδυάζει query ΚΑΙ φίλτρο', () => {
    expect(filterUsers(USERS, 'gmail', 'disabled').map((u) => u.email)).toEqual([
      'banned@gmail.com',
    ]);
  });
});
