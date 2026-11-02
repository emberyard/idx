import { describe, expect, it, vi } from 'vitest';
import { INTERRUPT, LIMIT_CARD } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { createResumeAtReset } from '../src/sessions/resume-at-reset.js';

describe('resume at reset (ticket 800)', () => {
  function harness(start = 1_000_000) {
    let now = start;
    const timers: { fn: () => void; at: number }[] = [];
    const send = vi.fn(async (_id: string, _text: string) => ({ messageId: 'm' }));
    const svc = createResumeAtReset({
      now: () => now,
      send,
      log: () => undefined,
      setTimer: (fn, ms) => { const row = { fn, at: now + ms }; timers.push(row); return row; },
      clearTimer: (t) => { const i = timers.indexOf(t as { fn: () => void; at: number }); if (i >= 0) timers.splice(i, 1); },
    });
    return {
      svc, send, timers,
      advance(ms: number) {
        now += ms;
        const due = timers.filter((t) => t.at <= now);
        for (const row of due) row.fn();
      },
    };
  }

  it('sends Continue once at the reset time and not before', async () => {
    const h = harness();
    const at = 1_000_000 + 60_000;
    expect(h.svc.arm('s1', at)).toEqual({ sessionId: 's1', at });
    h.advance(59_000);
    expect(h.send).not.toHaveBeenCalled();
    h.advance(1_000);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith('s1', INTERRUPT.continuePrompt);
    expect(h.svc.list()).toEqual([]);
    h.advance(60_000);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('does nothing until armed, and Undo cancels the one message', () => {
    const h = harness();
    h.advance(1_000);
    expect(h.send).not.toHaveBeenCalled();
    h.svc.arm('s1', 1_000_000 + 5_000);
    h.svc.clear('s1');
    h.advance(10_000);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.svc.list()).toEqual([]);
  });

  it('a second tick replaces the first; still one message', () => {
    const h = harness();
    h.svc.arm('s1', 1_000_000 + 5_000);
    h.svc.arm('s1', 1_000_000 + 8_000);
    expect(h.timers).toHaveLength(1);
    h.advance(5_000);
    expect(h.send).not.toHaveBeenCalled();
    h.advance(3_000);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('two chats are independent', () => {
    const h = harness();
    h.svc.arm('a', 1_000_000 + 1_000);
    h.svc.arm('b', 1_000_000 + 2_000);
    h.advance(1_000);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith('a', 'Continue');
    h.advance(1_000);
    expect(h.send).toHaveBeenCalledTimes(2);
  });

  it('refuses a time in the past, too far ahead, or past the cap', () => {
    const h = harness();
    expect(() => h.svc.arm('s', 1_000_000)).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => h.svc.arm('s', 1_000_000 + LIMIT_CARD.resume.maxAheadMs + 1)).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    for (let i = 0; i < LIMIT_CARD.resume.maxPending; i++) h.svc.arm(`s${i}`, 1_000_000 + 1_000);
    expect(() => h.svc.arm('overflow', 1_000_000 + 1_000)).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect(() => h.svc.arm('s0', 1_000_000 + 2_000)).not.toThrow();
  });

  it('a failed send is not tried again', async () => {
    let now = 0;
    const timers: { fn: () => void; at: number }[] = [];
    const send = vi.fn(async () => { throw new Error('gone'); });
    const svc = createResumeAtReset({
      now: () => now,
      send,
      log: () => undefined,
      setTimer: (fn, ms) => { const row = { fn, at: now + ms }; timers.push(row); return row; },
      clearTimer: () => undefined,
    });
    svc.arm('s1', 10);
    now = 10;
    timers[0]!.fn();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(svc.list()).toEqual([]);
  });
});
