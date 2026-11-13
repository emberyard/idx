import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { makePermission, makeSession } from '../test/fixtures';
import type { IdxState } from '../store/store';
import { PRESSED_ALLOW } from './pressedCopy';
import {
  cancelUndo, clearFailed, closePressed, dropPressed, reconcilePressed, resetPending, sendAnswer, sendPendingNow, startUndo, startUndoAll, usePending, usePressedNotes,
  type Sender,
} from './pending';

/**
 * IDX-1196: edges the phone parity table does not cover. A press is sent once, a failure can be retried,
 * and a press is dropped when the chat, the connection, or the command is no longer the one that was pressed.
 */

const inputKey = JSON.stringify({ command: 'ls' });
const sender = (run: Sender['run'], over: Partial<Sender> = {}): Sender => ({ run, stillPending: () => false, check: false, ...over });

function world(over: Partial<Pick<IdxState, 'connection' | 'sessions' | 'pendingArchive' | 'permissions' | 'live' | 'liveKnown'>> = {}): IdxState {
  const session = makeSession({ id: 's1', projectId: 'p1' });
  return {
    connection: 'open',
    sessions: { s1: session },
    pendingArchive: {},
    permissions: { s1: [makePermission({ id: 'p1', sessionId: 's1', input: { command: 'ls' } })] },
    live: {},
    liveKnown: false,
    ...over,
  } as IdxState;
}

beforeEach(() => { resetPending(); vi.useFakeTimers(); });
afterEach(() => { resetPending(); vi.useRealTimers(); });

describe('pending answer edges', () => {
  it('a second send while the first is in flight does nothing; a failure can be retried once', async () => {
    let runs = 0;
    let reject = true;
    const go = sender(async () => { runs += 1; if (reject) throw new Error('offline'); });
    expect(sendAnswer('p1', 's1', 'deny', go)).toBe(true);
    expect(sendAnswer('p1', 's1', 'deny', go)).toBe(false);
    expect(runs).toBe(1);
    await act(async () => { await Promise.resolve(); });
    expect(usePending.getState().entries.p1?.state).toBe('failed');
    expect(usePending.getState().entries.p1?.error).toBe('offline');
    clearFailed('p1');
    reject = false;
    expect(sendAnswer('p1', 's1', 'deny', go)).toBe(true);
    expect(runs).toBe(2);
    await act(async () => { await Promise.resolve(); });
    expect(usePending.getState().entries.p1?.state).toBe('sent');
  });

  it('a send that is still waiting is marked failed; one that is not checked is cleared after the sent line', async () => {
    sendAnswer('stay', 's1', 'allow', sender(async () => undefined, { stillPending: () => true, check: true }));
    sendAnswer('gone', 's1', 'allow', sender(async () => undefined, { check: false }));
    await act(async () => { await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(APPROVAL_FLOW.confirmMs); });
    expect(usePending.getState().entries.stay?.state).toBe('failed');
    expect(usePending.getState().entries.stay?.error).toBe(APPROVAL_FLOW.copy.failed);
    expect(usePending.getState().entries.gone?.state).toBe('sent');
    act(() => { vi.advanceTimersByTime(APPROVAL_FLOW.sentLineMs); });
    expect(usePending.getState().entries.gone).toBeUndefined();
    expect(usePending.getState().entries.stay?.state).toBe('failed');
  });

  it('offline, archive, and a stopped chat drop the press; a shell chat and a missing list do not', () => {
    const run = vi.fn(async () => undefined);
    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    expect(reconcilePressed(world({ connection: 'closed' }))).toEqual(['p1']);
    expect(usePressedNotes.getState().notes.p1).toBe(PRESSED_ALLOW.disconnected);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(run).not.toHaveBeenCalled();

    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    const archived = makeSession({ id: 's1', projectId: 'p1', archived: true });
    expect(reconcilePressed(world({ sessions: { s1: archived } }))).toEqual(['p1']);
    expect(usePressedNotes.getState().notes.p1).toBe(PRESSED_ALLOW.archived);

    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    expect(reconcilePressed(world({ liveKnown: true, live: {} }))).toEqual(['p1']);
    expect(usePressedNotes.getState().notes.p1).toBe(PRESSED_ALLOW.stopped);

    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    const shell = makeSession({ id: 's1', projectId: 'p1' });
    (shell as { kind: string }).kind = 'shell';
    expect(reconcilePressed(world({ sessions: { s1: shell }, liveKnown: true, live: {} }))).toEqual([]);
    expect(reconcilePressed(world({ permissions: {} }))).toEqual([]);
    expect(usePending.getState().entries.p1?.state).toBe('undo');
  });

  it('a changed command or a replacement card drops the press, and undo after the send is too late', () => {
    const run = vi.fn(async () => undefined);
    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    const changed = world({ permissions: { s1: [makePermission({ id: 'p1', sessionId: 's1', input: { command: 'rm' } })] } });
    expect(reconcilePressed(changed)).toEqual(['p1']);
    expect(usePressedNotes.getState().notes.p1).toBe(PRESSED_ALLOW.replaced);

    startUndo('p1', 's1', sender(run), 60_000, inputKey, []);
    const next = makePermission({ id: 'p2', sessionId: 's1', input: { command: 'pwd' } });
    expect(reconcilePressed(world({ permissions: { s1: [next] } }))).toEqual(['p1']);
    expect(usePressedNotes.getState().notes.p2).toBe(PRESSED_ALLOW.replaced);
    expect(usePressedNotes.getState().notes.p1).toBe(PRESSED_ALLOW.replaced);
    expect(run).not.toHaveBeenCalled();

    startUndo('p9', 's1', sender(run), 60_000, inputKey, []);
    expect(sendPendingNow('p9')).toBe(true);
    expect(cancelUndo('p9')).toBe('too-late');
    expect(sendPendingNow('p9')).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('undo cancels one batch and not a press beside it; closing refuses a later press', () => {
    const run = vi.fn(async () => undefined);
    const batch = startUndoAll([
      { id: 'a', sessionId: 's1', sender: sender(run) },
      { id: '', sessionId: 's1', sender: sender(run) },
      { id: 'b', sessionId: 's1', sender: sender(run) },
    ], 60_000);
    expect(batch).toBeTruthy();
    expect(startUndo('c', 's1', sender(run), 60_000)).toBe(true);
    expect(cancelUndo('a')).toBe('cancelled');
    expect(usePending.getState().entries.a).toBeUndefined();
    expect(usePending.getState().entries.b).toBeUndefined();
    expect(usePending.getState().entries.c?.state).toBe('undo');
    expect(dropPressed(PRESSED_ALLOW.quitting)).toEqual(['c']);
    expect(usePressedNotes.getState().notes.c).toBe(PRESSED_ALLOW.quitting);
    closePressed();
    expect(startUndo('d', 's1', sender(run), 60_000)).toBe(false);
    expect(startUndoAll([{ id: 'd', sessionId: 's1', sender: sender(run) }])).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(run).not.toHaveBeenCalled();
  });
});
