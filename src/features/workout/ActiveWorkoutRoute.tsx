import { Navigate } from 'react-router-dom';
import { useActiveWorkout } from '@/hooks/useActiveWorkout';

/**
 * `/workout/active`. Την ίδια την οθόνη τη στήνει το AppShell, που την κρατά ζωντανή
 * και όσο ο χρήστης κοιτά άλλη σελίδα. Χωρίς ανοιχτή προπόνηση (π.χ. μόλις τελείωσε)
 * γυρνάμε στο ημερολόγιο.
 */
export function ActiveWorkoutRoute() {
  const active = useActiveWorkout();
  // undefined = ακόμα φορτώνει το IndexedDB· μη κάνεις redirect πριν απαντήσει.
  if (active === undefined) return null;
  if (active === null) return <Navigate to="/calendar" replace />;
  return null;
}
