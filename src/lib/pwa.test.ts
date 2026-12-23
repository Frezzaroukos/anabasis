import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepUpdated } from './pwa';

const reload = vi.fn();
let workoutOpen: boolean;
let waiting: { postMessage: ReturnType<typeof vi.fn> } | null;
let update: ReturnType<typeof vi.fn>;
let container: EventTarget & { controller: unknown; register: () => Promise<unknown> };
/** Οι ακροατές του `document` ζουν όσο η σελίδα· εδώ κάθε τεστ είναι νέα σελίδα. */
let page: AbortController;

function start({ controlled }: { controlled: boolean }) {
  container = Object.assign(new EventTarget(), {
    controller: controlled ? {} : null,
    register: async () => ({
      get waiting() {
        return waiting;
      },
      update,
    }),
  });
  vi.stubGlobal('navigator', { serviceWorker: container });
  return keepUpdated(async () => workoutOpen, reload);
}

async function turn(visibility: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
}
async function changeController() {
  container.dispatchEvent(new Event('controllerchange'));
  await settle();
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  page = new AbortController();
  const listen = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((type, listener) =>
    listen(type, listener, { signal: page.signal }),
  );
  workoutOpen = false;
  waiting = null;
  update = vi.fn().mockResolvedValue(undefined);
  reload.mockReset();
});

afterEach(() => {
  page.abort();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('keepUpdated', () => {
  it('παίρνει στο άνοιγμα την έκδοση που περιμένει', async () => {
    waiting = { postMessage: vi.fn() };
    await start({ controlled: true });
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('ψάχνει όταν γυρίζεις, και αλλάζει μόνο όταν φεύγεις', async () => {
    await start({ controlled: true });
    waiting = { postMessage: vi.fn() };
    await turn('visible');
    expect(update).toHaveBeenCalled();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await turn('hidden');
    expect(waiting.postMessage).toHaveBeenCalledOnce();
  });

  it.each([
    ['ανοιχτή προπόνηση', () => void (workoutOpen = true)],
    ['γραμμένο κείμενο', () => void (document.body.innerHTML = '<textarea>Έλξεις 5x5</textarea>')],
    ['ανοιχτό παράθυρο', () => void (document.body.innerHTML = '<div role="dialog"></div>')],
  ])('με %s περιμένει', async (_, occupy) => {
    await start({ controlled: true });
    waiting = { postMessage: vi.fn() };
    occupy();
    await turn('hidden');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    // Ούτε όταν την πήρε μια άλλη καρτέλα.
    await changeController();
    expect(reload).not.toHaveBeenCalled();
  });

  it('ξαναφορτώνει όταν αναλάβει η νέα έκδοση, όχι στην πρώτη εγκατάσταση', async () => {
    await start({ controlled: false });
    await changeController();
    expect(reload).not.toHaveBeenCalled();
    await changeController();
    expect(reload).toHaveBeenCalledOnce();
  });
});
