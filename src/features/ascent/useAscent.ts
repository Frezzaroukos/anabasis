import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getAscent, type Ascent } from '@/lib/db/ascent';

export const useAscent = (): Ascent | undefined => useLiveQuery(() => getAscent(), []);

const SEEN = 'anabasis.ascent.seen';

/** Το υψόμετρο που είδε ο χρήστης την τελευταία φορά, ή `null`. */
function readSeen(): number | null {
  try {
    const seen = Number.parseInt(localStorage.getItem(SEEN) ?? '', 10);
    return Number.isFinite(seen) && seen >= 0 ? seen : null;
  } catch {
    return null;
  }
}

/**
 * Από ποιο υψόμετρο ξεκινά η σκηνή. Με αυτό η οθόνη ανοίγει αμέσως στο σωστό βουνό,
 * πριν διαβαστεί η βάση, και μετά από προπόνηση ανεβαίνουν μόνο τα καινούργια σκαλιά.
 */
export function useSeenAltitude(altitudeM: number | undefined): number | null {
  const [seen] = useState(readSeen);
  useEffect(() => {
    if (altitudeM === undefined) return;
    try {
      localStorage.setItem(SEEN, String(altitudeM));
    } catch {
      /* ιδιωτική περιήγηση: απλώς δεν θυμάται */
    }
  }, [altitudeM]);
  return seen;
}
