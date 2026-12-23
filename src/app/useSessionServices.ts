import { useEffect } from 'react';

/**
 * Ό,τι τρέχει στο παρασκήνιο όσο κάποιος είναι συνδεδεμένος: συγχρονισμός,
 * έλεγχος πρόσβασης και η εφάπαξ διόρθωση παλιών ρεκόρ. Φορτώνονται μετά το
 * πρώτο paint, γιατί είναι βαριά.
 */
export function useSessionServices(accountId: string | undefined, ready: boolean): void {
  useEffect(() => {
    if (!accountId || !ready) return;
    // Στη συσκευή ζουν σετ που ίσως δεν ανέβηκαν ακόμα: ο browser να μην τα σβήσει
    // όταν στενέψει ο χώρος.
    void navigator.storage?.persist?.().catch(() => {});
    let stopped = false;
    const stops: (() => void)[] = [];
    void Promise.all([
      import('@/lib/api/auth'),
      import('@/lib/sync'),
      import('@/lib/db/prDatesMigration'),
    ]).then(([auth, sync, migration]) => {
      if (stopped) return;
      // Μετά το bootstrap της βάσης, αλλιώς τα hooks θα έπιαναν και τα seeds.
      stops.push(sync.initAutoSync(), auth.watchSession());
      migration.schedulePRDatesMigration(sync.whenInitialSyncSettled);
    });
    return () => {
      stopped = true;
      for (const stop of stops) stop();
    };
  }, [accountId, ready]);
}
