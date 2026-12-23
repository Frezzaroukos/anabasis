import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { renderAt } from '@/test/render';
import { __resetRestSound } from '../restSound';
import { __resetRestTimer, startRest } from '../restTimer';
import { RestTimerBar } from './RestTimerBar';

vi.mock('@/hooks/useAppSettings', () => ({
  useAppSettings: () => ({ rest_timer_enabled: true, notify_rest_timer: true }),
}));

/** Όπως στο iPhone: ήχος μόνο από context που ξεκίνησε μέσα σε πάτημα. */
let inGesture = false;
const contexts: FakeAudioContext[] = [];

class FakeAudioContext {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  allowed = false;
  beeps: string[] = [];
  constructor() {
    contexts.push(this);
  }
  resume() {
    this.allowed ||= inGesture;
    if (!this.allowed) return new Promise<void>(() => {});
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }
  createGain() {
    const gain = { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
    return { gain, connect: () => {} };
  }
  createOscillator() {
    const start = () => void this.beeps.push(this.state);
    return { type: '', frequency: { value: 0 }, connect: (to: unknown) => to, start, stop: () => {} };
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  contexts.length = 0;
  __resetRestTimer();
  __resetRestSound();
});
afterEach(() => {
  cleanup();
  __resetRestTimer();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tap = async () => {
  inGesture = true;
  fireEvent.click(document.body);
  inGesture = false;
  await act(async () => {});
};

it('το τέλος της ανάπαυσης ακούγεται και στο iPhone, σε κάθε σετ', async () => {
  renderAt('/workout/active', <RestTimerBar />);
  for (let set = 0; set < 2; set++) {
    await tap();
    act(() => startRest(5));
    await act(async () => void vi.advanceTimersByTime(5300));
  }

  expect(contexts.flatMap((context) => context.beeps)).toEqual(['running', 'running']);
  expect(contexts).toHaveLength(1);
});

it('ο ήχος δεν μένει ανοιχτός όσο τρέχει η ανάπαυση', async () => {
  renderAt('/workout/active', <RestTimerBar />);
  await tap();
  act(() => startRest(60));
  expect(contexts[0]!.state).toBe('suspended');
});
