import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FOCUS_KEYS } from '#config';
import { focusAsk, type FocusAsk, moveFocus, resetFocusPolicyForTests } from './focusPolicy';

/** ticket 1882: random presses, typing, waits and unasked or delayed moves. Once the person types, nothing moves them until they press for it. */
const SEED = Number(process.env.IDX_FOCUS_SEED ?? 1882);
const rng = (seed: number) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('the focus rule under random sequences', () => {
  it(`never takes a field being typed in (seed ${SEED})`, { timeout: 30_000 }, () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const next = rng(SEED);
    const pick = <T,>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!;
    document.body.innerHTML = '<textarea></textarea><input><div class="xterm"><textarea></textarea></div><button>a</button><button>b</button>';
    const all = [...document.querySelectorAll<HTMLElement>('textarea, input, button')];
    const fields = all.filter((e) => e.tagName !== 'BUTTON');
    for (let run = 0; run < 200; run += 1) {
      resetFocusPolicyForTests();
      let typing: HTMLElement | null = null;
      let asked: FocusAsk | null = null;
      for (let step = 0; step < 30; step += 1) {
        const did = pick(['type', 'ask', 'unasked', 'delayed', 'click', 'wait'] as const);
        if (did === 'type') { typing = pick(fields); typing.focus(); fireEvent.keyDown(typing, { key: pick(['a', ' ', 'Backspace']) }); asked = null; }
        else if (did === 'click') { const b = pick(all.slice(-2)); fireEvent.pointerDown(b); b.focus(); typing = null; asked = null; }
        else if (did === 'ask') asked = focusAsk();
        else if (did === 'wait') vi.advanceTimersByTime(Math.floor(next() * FOCUS_KEYS.commandMs * 2));
        else {
          const to = pick(all);
          const moved = moveFocus(to, did === 'delayed' ? asked ?? undefined : undefined);
          // A delayed move asked for after the last key stands: that is the person's own press.
          if (typing && !(did === 'delayed' && asked)) expect([run, step, moved]).toEqual([run, step, false]);
          if (moved) typing = null;
        }
      }
    }
  });
});
