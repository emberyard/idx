import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutputIdle, type ActivityKind } from '../src/terminal/output-idle.js';

describe('IDX-416 OutputIdle (Gemini / agy terminal chats, no hooks)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const run = () => {
    vi.useFakeTimers();
    const out: ActivityKind[] = [];
    const s = new OutputIdle((_id, k) => out.push(k), 4000, () => Date.now());
    return { out, s };
  };

  it('Enter + real output = working; quiet for idleMs = done (once); typing = seen', () => {
    const { out, s } = run();
    s.input('t', 'fix the bug');
    s.input('t', '\r');
    s.output('t', 30); // the echo alone is not a turn
    expect(out).toEqual([]);
    s.output('t', 600);
    expect(out).toEqual(['working']);
    vi.advanceTimersByTime(3000); s.output('t', 40); // a spinner tick keeps it working
    vi.advanceTimersByTime(3900);
    expect(out).toEqual(['working']);
    vi.advanceTimersByTime(200);
    expect(out).toEqual(['working', 'done']);
    s.output('t', 900); // a redraw after done is not a new turn
    vi.advanceTimersByTime(10_000);
    expect(out).toEqual(['working', 'done']);
    s.input('t', '\x1b[I'); // a focus report is not typing
    expect(out).toEqual(['working', 'done']);
    s.input('t', 'x');
    expect(out).toEqual(['working', 'done', 'seen']);
  });

  it('Enter on an empty prompt with no output starts nothing; restored scrollback before any Enter starts nothing', () => {
    const { out, s } = run();
    s.output('t', 5000);
    s.input('t', '\r');
    vi.advanceTimersByTime(20_000);
    expect(out).toEqual([]);
  });
});
