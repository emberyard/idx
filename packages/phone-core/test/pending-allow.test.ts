import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { createPendingAllows, type AllowSend } from '../src/pending-allow.ts';

afterEach(() => {
  vi.useRealTimers();
});

function harness() {
  vi.useFakeTimers();
  const sent: AllowSend[] = [];
  const store = createPendingAllows((item) => sent.push(item));
  return { store, sent };
}

describe('pending allows (IDX-1185 PH-01)', () => {
  it('sends after the undo window even when the screen that pressed Allow is gone', () => {
    const { store, sent } = harness();
    expect(store.pressAllow('req-a', 'chat-1')).toBe(true);
    // The screen unmounts. The store is all that remains.
    expect(store.list().map((row) => row.requestId)).toEqual(['req-a']);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
    expect(store.list()).toEqual([]);
  });

  it('Deny during the window cancels the pending Allow and a later tick sends nothing', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(store.deny('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.list()).toEqual([]);
  });

  it('Undo during the window sends nothing, and the row stays reachable until then', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(store.secondsLeft('req-a')).toBe(1);
    expect(store.list()).toHaveLength(1);
    expect(store.undo('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.undo('req-a')).toBe('none');
  });

  it('never sends without a press', () => {
    const { store, sent } = harness();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs * 3);
    expect(store.runNow('req-a')).toBe(false);
    expect(store.undo('req-a')).toBe('none');
    expect(sent).toEqual([]);
  });

  it('never sends twice', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    expect(store.pressAllow('req-a', 'chat-1')).toBe(false);
    expect(store.runNow('req-a')).toBe(true);
    expect(store.runNow('req-a')).toBe(false);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
  });

  it('never applies one press to another request', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    store.pressAllow('req-b', 'chat-2');
    expect(store.undo('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-b', sessionId: 'chat-2' }]);
  });

  it('a lost connection during the window leaves the request unanswered', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(1000);
    store.dropAll();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.list()).toEqual([]);
  });

  it('closing the app during the window does not send, and a new store does not resume the send', () => {
    vi.useFakeTimers();
    const sent: AllowSend[] = [];
    const first = createPendingAllows((item) => sent.push(item));
    first.pressAllow('req-a', 'chat-1');
    first.close();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    const second = createPendingAllows((item) => sent.push(item));
    expect(second.list()).toEqual([]);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(first.pressAllow('req-a', 'chat-1')).toBe(false);
  });

  it('Allow now sends once, before the window ends', () => {
    const { store, sent } = harness();
    store.pressAllow('req-a', 'chat-1');
    expect(store.runNow('req-a')).toBe(true);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
  });
});

describe('allow all low risk (IDX-1185 PH-19)', () => {
  it('one undo cancels the whole batch; the deadline sends each request once', () => {
    const { store, sent } = harness();
    const batch = store.pressAllowAll([
      { requestId: 'a', sessionId: 'c1' },
      { requestId: 'b', sessionId: 'c2' },
    ]);
    expect(batch).toBeTruthy();
    expect(store.undo('a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);

    const again = store.pressAllowAll([
      { requestId: 'a', sessionId: 'c1' },
      { requestId: 'b', sessionId: 'c2' },
    ]);
    expect(again).toBeTruthy();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([
      { requestId: 'a', sessionId: 'c1' },
      { requestId: 'b', sessionId: 'c2' },
    ]);
  });

  it('a lost connection drops the batch without sending', () => {
    const { store, sent } = harness();
    store.pressAllowAll([{ requestId: 'a', sessionId: 'c1' }]);
    store.dropAll();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
  });
});
