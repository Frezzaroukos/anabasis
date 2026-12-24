import { useEffect, useState } from 'react';

/** Μετρά δευτερόλεπτα προς το μηδέν· το δεύτερο ξαναρχίζει από όσα του δώσεις. */
export function useCountdown(from = 0): [seconds: number, restart: (from: number) => void] {
  const [seconds, setSeconds] = useState(from);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds];
}
