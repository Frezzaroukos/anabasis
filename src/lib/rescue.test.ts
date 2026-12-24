import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '../test/fakeServer';

const script = readFileSync(resolve(process.cwd(), 'public/rescue.js'), 'utf8');
const originalLocation = window.location;
const waiting = { postMessage: vi.fn() };
const reload = vi.fn();
let workers: EventTarget;
let registration: { waiting: typeof waiting | null; installing: null; update: () => Promise<void> };
let comeBack: () => void;

/** Μια φρέσκια σελίδα, πέντε δευτερόλεπτα αφού φόρτωσε. */
async function openPage({ started = false, hasWaiting = true } = {}) {
  document.body.innerHTML = started ? '<main></main>' : '<div id="app-skeleton"></div>';
  registration = {
    waiting: hasWaiting ? waiting : null,
    installing: null,
    update: vi.fn().mockResolvedValue(undefined),
  };
  workers = Object.assign(new EventTarget(), {
    controller: {},
    getRegistration: async () => registration,
  });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  // Οι ακροατές της σελίδας μένουν μέσα στη δοκιμή: το «load» μόλις έγινε.
  const page = {
    visibilityState: 'visible',
    getElementById: (id: string) => document.getElementById(id),
    addEventListener: (_: string, listener: () => void) => (comeBack = listener),
  };
  new Function('addEventListener', 'document', script)(
    (_: string, onLoad: () => void) => onLoad(),
    page,
  );
  await vi.advanceTimersByTimeAsync(5000);
}
const changeWorker = () => workers.dispatchEvent(new Event('controllerchange'));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', createMemoryStorage());
  // @ts-expect-error -- το jsdom δεν ξαναφορτώνει σελίδες
  delete window.location;
  window.location = { ...originalLocation, reload } as unknown as Location;
  waiting.postMessage.mockReset();
  reload.mockReset();
});

afterEach(() => {
  window.location = originalLocation;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('public/rescue.js', () => {
  it('όταν η εφαρμογή δεν άνοιξε ποτέ, δίνει τη θέση στη νέα έκδοση και ξαναφορτώνει', async () => {
    await openPage();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    changeWorker();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('όσο η εφαρμογή τρέχει δεν κάνει τίποτα', async () => {
    await openPage({ started: true });
    changeWorker();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('αν η εφαρμογή άνοιξε στο μεταξύ, δεν της κόβει ό,τι κάνεις', async () => {
    await openPage();
    document.body.innerHTML = '<main></main>';
    changeWorker();
    expect(reload).not.toHaveBeenCalled();
  });

  it('χωρίς άλλη έκδοση μένει ήσυχο', async () => {
    await openPage({ hasWaiting: false });
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('ξαναψάχνει όταν γυρίσει κάποιος στην εφαρμογή', async () => {
    await openPage({ hasWaiting: false });
    registration.waiting = waiting;
    comeBack();
    await vi.advanceTimersByTimeAsync(5000);
    expect(waiting.postMessage).toHaveBeenCalledOnce();
  });

  it('αν και η επόμενη έκδοση σκάει, δεν μπαίνει σε κύκλο', async () => {
    await openPage();
    changeWorker();
    await openPage();
    await openPage();
    expect(waiting.postMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60_000);
    await openPage();
    expect(waiting.postMessage).toHaveBeenCalledTimes(2);
  });
});
