import { useEffect } from 'react';
import { IS_DEMO } from '@/lib/demo';

/**
 * Ό,τι τρέχει στο παρασκήνιο όσο κάποιος είναι συνδεδεμένος: συγχρονισμός, όσα βλέπουν
 * οι φίλοι, έλεγχος πρόσβασης και η εφάπαξ διόρθωση παλιών ρεκόρ. Φορτώνονται μετά το
 * πρώτο paint, γιατί είναι βαριά.
 */
export function useSessionServices(accountId: string | undefined, ready: boolean): void {
  useEffect(() => {
    if (!accountId || !ready || IS_DEMO) return;
    // Στη συσκευή ζουν σετ που ίσως δεν ανέβηκαν ακόμα: ο browser να μην τα σβήσει
    // όταν στενέψει ο χώρος.
    void navigator.storage?.persist?.().catch(() => {});
    let stopped = false;
    const stops: (() => void)[] = [];
    void Promise.all([
      import('@/lib/api/auth'),
      import('@/lib/sync'),
      import('@/lib/db/prDatesMigration'),
      import('@/features/friends/friends'),
    ]).then(([auth, sync, migration, friends]) => {
      if (stopped) return;
      // Μετά το bootstrap της βάσης, αλλιώς τα hooks θα έπιαναν και τα seeds.
      // Οι φίλοι βλέπουν την προπόνηση μόλις ανέβει, χωρίς να ανοίξει κανείς τη σελίδα τους.
      const publish = () => void friends.publishIfFollowed().catch(() => {});
      stops.push(sync.onSynced(publish), sync.initAutoSync(), auth.watchSession());
      migration.schedulePRDatesMigration(sync.whenInitialSyncSettled);
    });
    return () => {
      stopped = true;
      for (const stop of stops) stop();
    };
  }, [accountId, ready]);
}
