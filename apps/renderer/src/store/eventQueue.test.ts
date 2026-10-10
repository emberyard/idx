import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../host/rpc';
import { makeMessage, textPart } from '../test/fixtures';
import { createSessionEventQueue } from './eventQueue';

function harness() {
  const applied: SessionEvent[][] = [];
  const frames: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const q = createSessionEventQueue((batch) => { applied.push(batch); }, {
    frame: (cb) => { frames.push(cb); return () => { frames.splice(frames.indexOf(cb), 1); }; },
    fallback: (cb) => { timers.push(cb); return () => { timers.splice(timers.indexOf(cb), 1); }; },
  });
  return { q, applied, runFrame: () => frames.splice(0).forEach((f) => f()), runTimer: () => timers.splice(0).forEach((f) => f()), frames, timers };
}
const delta = (text: string, messageId = 'm1', kind: 'text' | 'thinking' = 'text'): SessionEvent => ({ sessionId: 's1', type: 'delta', messageId, kind, text });

describe('session event queue', () => {
  it('applies deltas once per frame, merging runs for the same message part', () => {
    const h = harness();
    h.q.push(delta('Hel')); h.q.push(delta('lo')); h.q.push(delta('x', 'm1', 'thinking'));
    expect(h.applied).toEqual([]);
    h.runFrame();
    expect(h.applied).toEqual([[delta('Hello'), delta('x', 'm1', 'thinking')]]);
    expect(h.timers).toEqual([]);
  });

  it('applies any other event at once, after flushing the deltas queued before it', () => {
    const h = harness();
    const msg: SessionEvent = { sessionId: 's1', type: 'message', message: makeMessage({ id: 'm1', role: 'assistant', parts: [textPart('Hello')] }) };
    h.q.push(delta('Hel'));
    h.q.push(msg);
    expect(h.applied).toEqual([[delta('Hel'), msg]]);
    h.runFrame();
    expect(h.applied).toHaveLength(1);
  });

  it('falls back to a timer when frames are throttled (hidden window)', () => {
    const h = harness();
    h.q.push(delta('a'));
    h.runTimer();
    expect(h.applied).toEqual([[delta('a')]]);
    expect(h.frames).toEqual([]);
  });

  it('dispose drops the scheduled flush', () => {
    const h = harness();
    h.q.push(delta('a'));
    h.q.dispose();
    expect(h.frames).toEqual([]);
    expect(h.timers).toEqual([]);
  });
});
