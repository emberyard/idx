import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { closePressed, dropPressed, resetPending, sendPendingNow, startUndo, startUndoAll, cancelUndo, usePending } from './pending';

/**
 * IDX-1183: the phone's case table (`packages/phone-core/test/pending-allow.test.ts`) run against the desktop store.
 * The renderer cannot import `@idx/phone-core` (it is not a dependency, and its protocol import does not resolve here),
 * so the table is copied. A "screen" is not part of the store: the timer is.
 */
interface AllowSend { requestId: string; sessionId: string }
interface PendingAllows {
  pressAllow(requestId: string, sessionId: string): boolean;
  pressAllowAll(items: readonly AllowSend[]): string | null;
  undo(requestId: string): 'undone' | 'none';
  deny(requestId: string): 'undone' | 'none';
  dropAll(): void;
  close(): void;
  list(): readonly { requestId: string }[];
  secondsLeft(requestId: string, now?: number): number;
  runNow(requestId: string): boolean;
}
afterEach(() => { resetPending(); vi.useRealTimers(); });

function desktop(): { store: PendingAllows; sent: AllowSend[] } {
  resetPending();
  const sent: AllowSend[] = [];
  const sender = (item: AllowSend) => ({
    run: async () => { sent.push(item); },
    stillPending: () => false,
    check: false,
  });
  const store: PendingAllows = {
    pressAllow: (requestId, sessionId) => startUndo(requestId, sessionId, sender({ requestId, sessionId })),
    pressAllowAll: (items) => startUndoAll(items.map((item) => ({ id: item.requestId, sessionId: item.sessionId, sender: sender(item) }))),
    undo: (requestId) => (cancelUndo(requestId) === 'cancelled' ? 'undone' : 'none'),
    deny: (requestId) => (cancelUndo(requestId) === 'cancelled' ? 'undone' : 'none'),
    runNow: (requestId) => sendPendingNow(requestId),
    dropAll: () => { dropPressed(); },
    close: () => { closePressed(); },
    list: () => Object.values(usePending.getState().entries).filter((e) => e.state === 'undo').map((e) => ({ requestId: e.id })),
    secondsLeft: (requestId, now = Date.now()) => {
      const e = usePending.getState().entries[requestId];
      if (!e || e.state !== 'undo') return 0;
      return Math.max(0, Math.ceil((e.until - now) / 1000));
    },
  };
  return { store, sent };
}

const table: { name: string; run: (h: { store: PendingAllows; sent: AllowSend[] }) => void }[] = [
  { name: 'sends after the undo window with no screen left', run: ({ store, sent }) => {
    expect(store.pressAllow('req-a', 'chat-1')).toBe(true);
    expect(store.list().map((row) => row.requestId)).toEqual(['req-a']);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
    expect(store.list()).toEqual([]);
  } },
  { name: 'Deny during the window cancels the pending Allow and sends nothing', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(store.deny('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.deny('req-a')).toBe('none');
  } },
  { name: 'Undo during the window sends nothing', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs - 1);
    expect(store.secondsLeft('req-a')).toBe(1);
    expect(store.undo('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.undo('req-a')).toBe('none');
  } },
  { name: 'never sends without a press', run: ({ store, sent }) => {
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs * 3);
    expect(store.runNow('req-a')).toBe(false);
    expect(store.undo('req-a')).toBe('none');
    expect(sent).toEqual([]);
  } },
  { name: 'never sends twice', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    expect(store.pressAllow('req-a', 'chat-1')).toBe(false);
    expect(store.runNow('req-a')).toBe(true);
    expect(store.runNow('req-a')).toBe(false);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
  } },
  { name: 'never applies one press to another request', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    store.pressAllow('req-b', 'chat-2');
    expect(store.undo('req-a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-b', sessionId: 'chat-2' }]);
  } },
  { name: 'a lost connection drops the press', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    vi.advanceTimersByTime(1000);
    store.dropAll();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.list()).toEqual([]);
  } },
  { name: 'closing refuses a later press and sends nothing', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    store.close();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.pressAllow('req-a', 'chat-1')).toBe(false);
  } },
  { name: 'Allow now sends once', run: ({ store, sent }) => {
    store.pressAllow('req-a', 'chat-1');
    expect(store.runNow('req-a')).toBe(true);
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'req-a', sessionId: 'chat-1' }]);
  } },
  { name: 'one undo cancels a whole batch; the deadline sends each once', run: ({ store, sent }) => {
    const batch = store.pressAllowAll([{ requestId: 'a', sessionId: 'c1' }, { requestId: 'b', sessionId: 'c2' }]);
    expect(batch).toBeTruthy();
    expect(store.undo('a')).toBe('undone');
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([]);
    expect(store.pressAllowAll([{ requestId: 'a', sessionId: 'c1' }, { requestId: 'b', sessionId: 'c2' }])).toBeTruthy();
    vi.advanceTimersByTime(APPROVAL_FLOW.undoMs);
    expect(sent).toEqual([{ requestId: 'a', sessionId: 'c1' }, { requestId: 'b', sessionId: 'c2' }]);
  } },
];

describe('pending allow parity (desktop, same table as phone-core)', () => {
  it.each(table)('$name', ({ run }) => {
    vi.useFakeTimers();
    run(desktop());
  });
});
