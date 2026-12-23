import { useEffect, useRef, useState } from 'react';

/**
 * Number ticker: ο αριθμός «ανεβαίνει» ως την τελική τιμή αντί να εμφανίζεται
 * απότομα — απαντά στο «ο αριθμός μόλις άλλαξε» (βλ. DESIGN-SPEC-V2, motion).
 * Ease-out ώστε το τέλος να «κάθεται»· 200-500ms, ποτέ παραπάνω.
 * Με prefers-reduced-motion η τιμή μπαίνει κατευθείαν — όχι προαιρετικό.
 */
export function useCountUp(target: number, durationMs = 450, decimals = 0): number {
  const [value, setValue] = useState(target);
  // Ό,τι δείχνει η οθόνη τώρα. Αν ο στόχος αλλάξει στη μέση της κίνησης,
  // συνεχίζουμε από εδώ· αλλιώς μένει ένας ενδιάμεσος αριθμός.
  const shown = useRef(target);

  useEffect(() => {
    const show = (next: number) => {
      shown.current = next;
      setValue(next);
    };
    const from = shown.current;
    if (from === target) return;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced || !Number.isFinite(target)) {
      show(target);
      return;
    }
    const factor = 10 ** decimals;
    let startedAt: number | null = null;
    let frame = 0;

    const tick = (now: number) => {
      startedAt ??= now;
      const p = (now - startedAt) / durationMs;
      if (p >= 1) {
        // Στο τέλος ο ίδιος ο αριθμός, όχι ο στρογγυλεμένος της κίνησης.
        show(target);
        return;
      }
      const eased = 1 - (1 - p) ** 3;
      show(Math.round((from + (target - from) * eased) * factor) / factor);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs, decimals]);

  return value;
}
