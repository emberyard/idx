import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import {
  allowingRow,
  APPROVAL_TEST_IDS,
  createPendingAllows,
  type AllowSend,
  type PendingAllows,
} from '@idx/phone-core';
import { allowSentHaptic, tapHaptic } from './haptic';
import { Button, Toast } from './kit';

/**
 * IDX-1185 PH-01: one store for the whole app. The timer is not in a screen, so leaving the chat
 * does not cancel an Allow and does not send it early. Undo sends nothing. Run now sends once.
 */
const listeners = new Set<() => void>();
const emit = (): void => { for (const l of listeners) l(); };
let sender: (item: AllowSend) => void = () => undefined;

const store: PendingAllows = createPendingAllows((item) => {
  allowSentHaptic();
  sender(item);
  emit();
});

function touch<T>(value: T): T {
  emit();
  return value;
}

export const pendingAllows = {
  pressAllow(requestId: string, sessionId: string): boolean {
    return touch(store.pressAllow(requestId, sessionId));
  },
  pressAllowAll(items: readonly AllowSend[]): string | null {
    return touch(store.pressAllowAll(items));
  },
  undo(requestId: string) {
    return touch(store.undo(requestId));
  },
  undoBatch(batchId: string) {
    return touch(store.undoBatch(batchId));
  },
  runNow(requestId: string): boolean {
    return store.runNow(requestId);
  },
  runNowBatch(batchId: string): boolean {
    return store.runNowBatch(batchId);
  },
  dropAll(): void {
    store.dropAll();
    emit();
  },
  list: () => store.list(),
  secondsLeft: (requestId: string, now?: number) => store.secondsLeft(requestId, now),
};

/** The screen that can reach the Mac registers this. Unmount does not clear it: the send still happens. */
export function bindAllowSender(fn: (item: AllowSend) => void): void {
  sender = fn;
}

/** Tests start from an empty window. */
export function resetPendingAllows(): void {
  store.dropAll();
  sender = () => undefined;
  emit();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** `list()` builds a new array every call. React requires the same snapshot until the store changes. */
let listCache: { key: string; rows: ReturnType<PendingAllows['list']> } = { key: '', rows: [] };
function listSnapshot() {
  const rows = store.list();
  const key = rows.map((r) => `${r.requestId}:${r.deadline}:${r.batchId ?? ''}`).join('|');
  if (key === listCache.key) return listCache.rows;
  listCache = { key, rows };
  return rows;
}

/**
 * The undo line for whatever Allow is armed, on whichever screen is showing.
 * One row: "Allowing in N s", Undo, Run now. A batch uses the Allow-all sentence.
 */
export function PendingAllowToast({ testID = APPROVAL_TEST_IDS.undo }: { testID?: string }) {
  const rows = useSyncExternalStore(subscribe, listSnapshot);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (rows.length === 0) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), ALLOW_ALL_SAFE.tickMs);
    return () => clearInterval(timer);
  }, [rows.length]);
  const first = rows[0];
  if (!first) return null;
  const seconds = store.secondsLeft(first.requestId);
  const row = allowingRow(seconds);
  const batch = first.batchId;
  const inBatch = batch ? rows.filter((r) => r.batchId === batch) : [];
  const line = batch ? ALLOW_ALL_SAFE.copy.allowing(inBatch.length, seconds) : row.line;
  return (
    <View>
      <Toast
        note={line}
        onAction={() => { if (batch) pendingAllows.undoBatch(batch); else pendingAllows.undo(first.requestId); }}
        actionLabel={row.undo}
        testID={testID}
        actionTestID={APPROVAL_TEST_IDS.undoButton}
      />
      <Button variant="ghost" label={row.runNow} onPress={() => { if (batch) pendingAllows.runNowBatch(batch); else pendingAllows.runNow(first.requestId); }} testID={APPROVAL_TEST_IDS.runNow} />
    </View>
  );
}

/**
 * Arm an action that is not an Allow (Later, Deny, Archive). It runs after `ms` unless Undo runs first.
 * Ticket 1819: arming a second action runs the first at once (its toast promised it), and leaving the screen does not cancel it:
 * the timer lives here, not in the screen, so the action still happens.
 */
type Armed = { run: () => void; timer: ReturnType<typeof setTimeout> };
let armedNow: Armed | null = null;
const armedListeners = new Set<(note: string | null) => void>();
let armedNote: string | null = null;
function setArmedNote(note: string | null): void {
  armedNote = note;
  for (const l of armedListeners) l(note);
}
function commitArmed(): void {
  const a = armedNow;
  if (!a) return;
  clearTimeout(a.timer);
  armedNow = null;
  setArmedNote(null);
  a.run();
}
/** Undo: the armed action is dropped and nothing is sent. */
function cancelArmed(): void {
  if (armedNow) clearTimeout(armedNow.timer);
  armedNow = null;
  setArmedNote(null);
}
/** Tests start from nothing armed. */
export function resetArmedActions(): void { cancelArmed(); }

export function useArmedAction(ms: number) {
  const [note, setNote] = useState<string | null>(armedNote);
  useEffect(() => {
    armedListeners.add(setNote);
    return () => { armedListeners.delete(setNote); };
  }, []);
  const arm = useCallback((text: string, run: () => void) => {
    commitArmed();
    tapHaptic();
    const entry: Armed = { run, timer: setTimeout(() => { if (armedNow === entry) commitArmed(); }, ms) };
    armedNow = entry;
    setArmedNote(text);
  }, [ms]);
  return { note, cancel: cancelArmed, arm };
}

/** The Undo line for Later. Nothing has been sent yet. */
export function UndoToast({ note, onUndo, testID }: { note: string | null; onUndo: () => void; testID: string }) {
  return <Toast variant="undo" note={note} onAction={onUndo} actionLabel={PHONE_WORDS.buttons.undo} testID={testID} />;
}
