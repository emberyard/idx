import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusMainSoon, focusWaitingCardSoon } from './regions';

/**
 * IDX-1196: a key that moves focus into a view chases the new view for a few frames. That chase has to stop
 * when a newer chase starts, and when the person has already moved focus somewhere else.
 */
describe('focus chase (IDX-1196)', () => {
  let frames: FrameRequestCallback[] = [];

  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  function installFrames(): void {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
  }

  function flush(max = 80): void {
    act(() => {
      for (let i = 0; i < max && frames.length > 0; i++) {
        const batch = frames.splice(0);
        for (const cb of batch) cb(0);
      }
    });
  }

  it('leaves focus where the person moved it', () => {
    installFrames();
    document.body.innerHTML = '<button id="side">side</button><main><button id="view">view</button></main><button id="other">other</button>';
    const side = document.getElementById('side') as HTMLButtonElement;
    const other = document.getElementById('other') as HTMLButtonElement;
    side.focus();
    focusMainSoon();
    other.focus();
    flush();
    expect(document.activeElement).toBe(other);
  });

  it('focuses the view when focus is still where the key left it', () => {
    installFrames();
    document.body.innerHTML = '<button id="side">side</button><main><button id="view">view</button></main>';
    const side = document.getElementById('side') as HTMLButtonElement;
    side.focus();
    focusMainSoon();
    flush();
    expect(document.activeElement?.id).toBe('view');
  });

  it('an earlier chase does not steal focus back after a newer one lands', () => {
    installFrames();
    document.body.innerHTML = '<main><button id="view">view</button><div id="card" data-permission-card tabindex="-1">card</div></main>';
    const view = document.getElementById('view') as HTMLButtonElement;
    view.remove();
    focusMainSoon();
    flush(1);
    const card = document.getElementById('card') as HTMLElement;
    card.focus();
    focusWaitingCardSoon();
    flush(1);
    expect(document.activeElement).toBe(card);
    document.querySelector('main')!.prepend(view);
    flush();
    expect(document.activeElement).toBe(card);
  });
});
