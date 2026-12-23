import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { afterOverlayCloses, useOverlay } from './useOverlay';

function Overlay({ name, open, onClose }: { name: string; open: boolean; onClose: () => void }) {
  useOverlay(open, onClose);
  return open ? (
    <div role="dialog" aria-label={name}>
      <button type="button" onClick={onClose}>{`close ${name}`}</button>
    </div>
  ) : null;
}

function Screen() {
  const [open, setOpen] = useState<string[]>([]);
  const add = (name: string) => setOpen((now) => [...now, name]);
  const remove = (name: string) => setOpen((now) => now.filter((x) => x !== name));
  return (
    <>
      <button type="button" onClick={() => add('form')}>open form</button>
      <button type="button" onClick={() => add('confirm')}>open confirm</button>
      <button type="button" onClick={() => setOpen(['confirm'])}>swap for confirm</button>
      <button
        type="button"
        onClick={() => {
          remove('form');
          window.history.pushState({ page: 'next' }, '', '/next');
        }}
      >
        close and go to next
      </button>
      <button
        type="button"
        onClick={() => {
          remove('form');
          afterOverlayCloses(() => window.history.replaceState({ page: 'saved' }, '', '/saved'));
        }}
      >
        close and replace
      </button>
      <Overlay name="form" open={open.includes('form')} onClose={() => remove('form')} />
      <Overlay name="confirm" open={open.includes('confirm')} onClose={() => remove('confirm')} />
    </>
  );
}

/** Το ιστορικό του browser απαντά αργότερα, όχι μέσα στο ίδιο κλικ. */
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 60)));
const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const back = async () => {
  act(() => window.history.back());
  await settle();
};
const escape = async () => {
  fireEvent.keyDown(document.body, { key: 'Escape' });
  await settle();
};
const openNow = () => screen.queryAllByRole('dialog').map((el) => el.getAttribute('aria-label'));

beforeEach(() => window.history.pushState({ page: 'list' }, '', '/list'));
afterEach(settle);

describe('useOverlay', () => {
  it('back closes the overlay and stays on the page', async () => {
    render(<Screen />);
    await click('open form');
    expect(openNow()).toEqual(['form']);
    await back();
    expect(openNow()).toEqual([]);
    expect(window.location.pathname).toBe('/list');
  });

  it('closing from the screen leaves no extra step for the next back', async () => {
    render(<Screen />);
    await click('open form');
    await click('close form');
    expect(window.history.state).toEqual({ page: 'list' });
  });

  it('closing a confirmation keeps the form under it open', async () => {
    render(<Screen />);
    await click('open form');
    await click('open confirm');
    await click('close confirm');
    expect(openNow()).toEqual(['form']);
  });

  it('back closes only the overlay on top', async () => {
    render(<Screen />);
    await click('open form');
    await click('open confirm');
    await back();
    expect(openNow()).toEqual(['form']);
    await back();
    expect(openNow()).toEqual([]);
    expect(window.location.pathname).toBe('/list');
  });

  it('an overlay that opens as another closes stays open', async () => {
    render(<Screen />);
    await click('open form');
    await click('swap for confirm');
    expect(openNow()).toEqual(['confirm']);
    await back();
    expect(openNow()).toEqual([]);
    expect(window.location.pathname).toBe('/list');
  });

  it('does not undo a page change that comes with closing', async () => {
    render(<Screen />);
    await click('open form');
    await click('close and go to next');
    expect(openNow()).toEqual([]);
    expect(window.location.pathname).toBe('/next');
  });

  it('back from that page skips the entry the overlay left behind', async () => {
    window.history.replaceState({ page: 'start', idx: 0 }, '', '/start');
    window.history.pushState({ page: 'list', idx: 1 }, '', '/list');
    render(<Screen />);
    await click('open form');
    fireEvent.click(screen.getByRole('button', { name: 'close form' }));
    window.history.pushState({ page: 'next', idx: 2 }, '', '/next');
    await settle();
    expect(window.location.pathname).toBe('/next');
    await back();
    expect(window.history.state).toEqual({ page: 'list', idx: 1 });
    await back();
    expect(window.location.pathname).toBe('/start');
  });

  it('a page that replaces this one waits for the overlay to leave the history', async () => {
    window.history.replaceState({ page: 'start' }, '', '/start');
    window.history.pushState({ page: 'list' }, '', '/list');
    render(<Screen />);
    await click('open form');
    await click('close and replace');
    expect(window.location.pathname).toBe('/saved');
    await back();
    expect(window.location.pathname).toBe('/start');
  });

  it('Escape closes only the overlay on top', async () => {
    render(<Screen />);
    await click('open form');
    await click('open confirm');
    await escape();
    expect(openNow()).toEqual(['form']);
    await escape();
    expect(openNow()).toEqual([]);
  });

  it('the page under it does not scroll until the last overlay closes', async () => {
    render(<Screen />);
    await click('open form');
    await click('open confirm');
    await click('close confirm');
    expect(document.body.style.overflow).toBe('hidden');
    await click('close form');
    expect(document.body.style.overflow).toBe('');
  });
});
