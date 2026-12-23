/**
 * Ο ήχος στο τέλος του διαλείμματος (WebAudio, χωρίς αρχείο ήχου).
 *
 * Το Safari βγάζει ήχο μόνο από AudioContext που ξεκίνησε μέσα σε πάτημα του χρήστη, και
 * το διάλειμμα τελειώνει μόνο του. Ένα κοινό context ξεκλειδώνει στο πρώτο πάτημα,
 * κοιμάται, και στο τέλος ξυπνά χωρίς να χρειάζεται άλλο.
 */
let context: AudioContext | null = null;
let unlocked = false;

export async function unlockRestSound(): Promise<void> {
  if (unlocked) return;
  try {
    context ??= new AudioContext();
    await context.resume();
    unlocked = true;
    await context.suspend();
  } catch {
    /* χωρίς ήχο σε αυτή τη συσκευή */
  }
}

export function playRestSound(): void {
  try {
    context ??= new AudioContext();
    const ctx = context;
    ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.onended = () => void ctx.suspend().catch(() => {});
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    /* χωρίς ήχο σε αυτή τη συσκευή */
  }
}

/** Μόνο για tests. */
export function __resetRestSound(): void {
  context = null;
  unlocked = false;
}
