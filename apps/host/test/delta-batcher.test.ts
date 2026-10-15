import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERF } from '@idx/protocol/config';
import type { SessionEvent } from '@idx/protocol/schemas';
import { DeltaBatcher } from '../src/sessions/delta-batcher.js';

let out: SessionEvent[];
let b: DeltaBatcher;
beforeEach(() => {
  vi.useFakeTimers();
  out = [];
  b = new DeltaBatcher((ev) => { out.push(ev); }, PERF.deltaBatchMs);
});
afterEach(() => { b.dispose(); vi.useRealTimers(); });

describe('DeltaBatcher', () => {
  it('coalesces a burst for one message into one delta after the window', () => {
    b.push({ messageId: 'm1', kind: 'text', text: 'Hel' });
    b.push({ messageId: 'm1', kind: 'text', text: 'lo ' });
    b.push({ messageId: 'm1', kind: 'text', text: 'world' });
    expect(out).toEqual([]);
    vi.advanceTimersByTime(PERF.deltaBatchMs);
    expect(out).toEqual([{ type: 'delta', messageId: 'm1', kind: 'text', text: 'Hello world' }]);
  });

  it('IDX-254: the first words after a quiet spell leave on the next tick, the rest of the stream still batches per window', () => {
    vi.setSystemTime(100_000);
    b.push({ messageId: 'm1', kind: 'text', text: 'Hi' });
    vi.advanceTimersByTime(0);
    expect(out).toEqual([{ type: 'delta', messageId: 'm1', kind: 'text', text: 'Hi' }]);
    b.push({ messageId: 'm1', kind: 'text', text: ' th' });
    b.push({ messageId: 'm1', kind: 'text', text: 'ere' });
    vi.advanceTimersByTime(PERF.deltaBatchMs - 1);
    expect(out).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(out.at(-1)).toEqual({ type: 'delta', messageId: 'm1', kind: 'text', text: ' there' });
    vi.advanceTimersByTime(PERF.deltaBatchMs * 3); // quiet again
    b.push({ messageId: 'm1', kind: 'text', text: '!' });
    vi.advanceTimersByTime(0);
    expect(out.at(-1)).toEqual({ type: 'delta', messageId: 'm1', kind: 'text', text: '!' });
  });

  it('keeps order across a change of message or kind', () => {
    b.push({ messageId: 'm1', kind: 'thinking', text: 'a' });
    b.push({ messageId: 'm1', kind: 'text', text: 'b' });
    b.push({ messageId: 'm2', kind: 'text', text: 'c' });
    b.push({ messageId: 'm2', kind: 'text', text: 'd' });
    vi.advanceTimersByTime(PERF.deltaBatchMs);
    expect(out).toEqual([
      { type: 'delta', messageId: 'm1', kind: 'thinking', text: 'a' },
      { type: 'delta', messageId: 'm1', kind: 'text', text: 'b' },
      { type: 'delta', messageId: 'm2', kind: 'text', text: 'cd' },
    ]);
  });

  it('interleaved messages still coalesce per message within the window', () => {
    b.push({ messageId: 'm1', kind: 'text', text: 'a' });
    b.push({ messageId: 'm2', kind: 'text', text: 'b' });
    b.push({ messageId: 'm1', kind: 'text', text: 'c' });
    b.push({ messageId: 'm2', kind: 'text', text: 'd' });
    vi.advanceTimersByTime(PERF.deltaBatchMs);
    expect(out).toEqual([
      { type: 'delta', messageId: 'm1', kind: 'text', text: 'ac' },
      { type: 'delta', messageId: 'm2', kind: 'text', text: 'bd' },
    ]);
  });

  it('flush() emits pending text now, so a following event never overtakes it', () => {
    b.push({ messageId: 'm1', kind: 'text', text: 'x' });
    b.flush();
    expect(out).toHaveLength(1);
    vi.advanceTimersByTime(PERF.deltaBatchMs * 2);
    expect(out).toHaveLength(1);
  });

  it('a steady stream leaves at most one event per window', () => {
    for (let i = 0; i < 200; i++) { b.push({ messageId: 'm1', kind: 'text', text: 'w' }); vi.advanceTimersByTime(5); }
    vi.advanceTimersByTime(PERF.deltaBatchMs);
    expect(out.length).toBeLessThanOrEqual(Math.ceil((200 * 5) / PERF.deltaBatchMs) + 1);
    expect(out.map((e) => (e.type === 'delta' ? e.text : '')).join('')).toBe('w'.repeat(200));
  });

  it('dispose() drops the timer without emitting', () => {
    b.push({ messageId: 'm1', kind: 'text', text: 'x' });
    b.dispose();
    vi.advanceTimersByTime(PERF.deltaBatchMs);
    expect(out).toEqual([]);
  });
});
