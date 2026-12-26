import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { requestTier } from '@idx/protocol/approval-tier';
import { PHONE_CHAT_V2, SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission } from '@idx/protocol/schemas';
import {
  allowingRow,
  APPROVAL_TEST_IDS,
  createAnswerQueue,
  createPendingAllows,
  needsSwipeLeft,
  type AllowSend,
  type AnswerOutcome,
  type Connection,
  type PendingAllows,
} from '@idx/phone-core';
import { allowSentHaptic, tapHaptic } from './haptic';
import { addToDraft } from './drafts';
import { keptStorage } from './phoneStore';
import { Button, Toast } from './kit';
import { liveConnection } from './live';
import { answerRequest, asked, type Answer } from './net';
import { useApp } from './store';

/**
 * IDX-1185 PH-01: one store for the whole app. The timer is not in a screen, so leaving the chat
 * does not cancel an Allow and does not send it early. Undo sends nothing. Run now sends once.
 *
 * Ticket 1899: leaving the APP sends what is held at once (`sendHeldAnswers`), because iOS stops the timers. Every answer goes through one
 * queue: with the Mac out of reach it is kept and tried again when the Mac is back. What makes that safe is the Mac's own rule: a request
 * is resolved once, by its id, and every later answer to that id is refused. Each try also reads the request first and sends nothing when
 * it is gone, was replaced, or no longer reads as it did when Allow was pressed.
 */
const listeners = new Set<() => void>();
const emit = (): void => { for (const l of listeners) l(); };
/** A screen drawn without the app around it (pictures) sends by itself; in the app the live connection does. */
let sender: (item: AllowSend) => void = () => undefined;

const settled = new Set<() => void>();
/** An answer was taken, refused, or found nothing waiting: what waits may have changed. */
export function onAnswerSettled(l: () => void): () => void {
  settled.add(l);
  return () => { settled.delete(l); };
}
/**
 * Ticket 1920: every answer on its way is also written down, so a restart of the app neither loses it in silence nor applies it late or to
 * a request that changed: it goes only while it is fresh and the request still says the same, and otherwise it is said as not given.
 */
interface KeptAnswer { answer: Answer; at: number }
const KEPT = 'answers';
const written = new Map<string, KeptAnswer>();
function writeAnswers(): void {
  try {
    if (written.size === 0) keptStorage.removeItem(KEPT);
    else keptStorage.setItem(KEPT, JSON.stringify([...written.values()]));
  } catch { /* no room: it still goes while the app is open */ }
}
const queue = createAnswerQueue({
  online: () => liveConnection()?.state === 'online',
  changed: () => {
    let gone = false;
    for (const id of [...written.keys()]) if (!queue.has(id)) { written.delete(id); gone = true; }
    if (gone) writeAnswers();
    let done = false;
    for (const key of [...tidies.keys()]) if (!queue.has(key)) { tidies.delete(key); done = true; }
    if (done) writeTidies();
    emit();
    for (const l of settled) l();
  },
});

/** Ticket 2039: an answer that did not go gives its typed words back to the message box they came from. */
const giveBack = (a: Answer | undefined): void => { if (a?.words) addToDraft(a.sessionId, a.words); };
/** The person took an answer back before the Mac had it. */
function dropAnswer(key: string, keep?: string): void {
  const was = queue.has(key) ? written.get(key)?.answer : undefined;
  queue.drop(key, keep);
  if (was && !queue.has(key)) giveBack(was);
}

/** Ticket 2010: Later and Archive are written down the same way, so a restart does not lose what the app said it would send. */
export interface KeptTidy { chatId: string; say: 'later' | 'archive'; /** What the chat said when it was pressed. */ mark: string; at: number }
const TIDIES = 'tidies';
const tidies = new Map<string, KeptTidy>();
function writeTidies(): void {
  try {
    if (tidies.size === 0) keptStorage.removeItem(TIDIES);
    else keptStorage.setItem(TIDIES, JSON.stringify([...tidies.values()]));
  } catch { /* no room: it still goes while the app is open */ }
}
export function keptTidies(): KeptTidy[] {
  try { return (JSON.parse(keptStorage.getItem(TIDIES) ?? '[]') as KeptTidy[]).filter((t) => t?.chatId && (t.say === 'later' || t.say === 'archive')); } catch { return []; }
}

/** What the request said when Allow was pressed, by request id. */
const pressed = new Map<string, string>();
function shownRequest(sessionId: string, requestId: string): Permission | undefined {
  const { chats, waiting, route } = useApp.getState();
  const row = waiting[sessionId]?.id === requestId ? waiting[sessionId] : undefined;
  const card = chats[sessionId]?.pending.find((p) => p.id === requestId);
  return route.name === 'chat' && route.id === sessionId ? card ?? row : row ?? card;
}

/** An answer that did not go, for the chat it belongs to. */
let failure: { sessionId: string; text: string } | null = null;
function fail(sessionId: string, text: string): void {
  failure = { sessionId, text };
  emit();
  useApp.setState({ inboxNote: text });
}

/** Allow or Deny, sent now. `may` is asked about the request as the Mac has it at that moment. The last answer to a request wins. */
export function sendAnswer(conn: Connection, a: Answer, may?: (p: Permission) => boolean): void {
  if (store.list().some((r) => r.requestId === a.permissionId)) store.undo(a.permissionId);
  if (armedNow?.key === a.permissionId) cancelArmed();
  failure = null;
  useApp.setState({ inboxNote: null });
  const p = shownRequest(a.sessionId, a.permissionId);
  // What it said when this was pressed. Without it nothing could tell a changed request after a restart, so none is written.
  if (p) { written.set(a.permissionId, { answer: { ...a, shown: asked(p) }, at: Date.now() }); writeAnswers(); }
  queueAnswer(conn, a, Date.now(), may);
}

function queueAnswer(conn: Connection, a: Answer, at: number, may?: (p: Permission) => boolean): void {
  let why: string | null = null;
  const words = PHONE_CONNECTION.sending.copy;
  queue.send({
    key: a.permissionId, chatId: a.sessionId, say: a.decision,
    run: async (wanted) => {
      if (Date.now() - at >= SEND_LATENCY.resendAheadMs) { why = words.answerTooOld; return 'refused'; }
      const out = await answerRequest(conn, a, wanted, may);
      if (out === 'done') linger(a.sessionId);
      if (out === 'refused' && a.shown !== undefined) why = words.answerChanged;
      return out;
    },
    failed: (end, said) => { giveBack(a); fail(a.sessionId, why ?? (a.decision === 'allow' ? APPROVAL_FLOW.copy.failed
      : end === 'refused' ? PHONE_WEB.copy.approval.unsentFor(PHONE_WORDS.buttons.deny)
        : said === undefined ? PHONE_WEB.copy.approval.answeredElsewhere : APPROVAL_FLOW.copy.tooLate)); },
  });
  emit();
}

/** The app started (or came back to this Mac): answers that never reached it are tried again, or said as not given. */
export function restoreAnswers(conn: Connection): void {
  let kept: KeptAnswer[];
  try { kept = JSON.parse(keptStorage.getItem(KEPT) ?? '[]') as KeptAnswer[]; } catch { return; }
  for (const k of kept) {
    if (!k?.answer?.permissionId || queue.has(k.answer.permissionId)) continue;
    written.set(k.answer.permissionId, k);
    queueAnswer(conn, k.answer, k.at);
  }
}

/**
 * An action on a chat itself (Archive, Later), kept the same way. `run` does one try. One that waited too long is not sent: by then the
 * chat may be doing something else.
 */
export function sendTidy(t: KeptTidy, run: (wanted: () => boolean, again: boolean) => Promise<AnswerOutcome>, failedText: string): void {
  useApp.setState({ inboxNote: null });
  const key = `chat:${t.chatId}`;
  let why = failedText;
  tidies.set(key, t);
  writeTidies();
  queue.send({
    key, chatId: t.chatId, say: t.say,
    run: async (wanted, again) => {
      if (Date.now() - t.at >= SEND_LATENCY.resendAheadMs) { why = PHONE_CONNECTION.sending.copy.tidyTooOld; return 'refused'; }
      return run(wanted, again);
    },
    failed: () => useApp.setState({ inboxNote: why }),
  });
  emit();
}

/** An Allow whose Undo time is over. Only a plain tool request that is still low risk and still asks for the same thing is allowed. */
export function sendArmedAllow(conn: Connection, item: AllowSend): void {
  const was = pressed.get(item.requestId);
  pressed.delete(item.requestId);
  sendAnswer(conn, { sessionId: item.sessionId, permissionId: item.requestId, decision: 'allow' },
    (p) => needsSwipeLeft(p) !== null && !p.held && requestTier(p) === 'low' && (was === undefined || was === asked(p)));
}

const store: PendingAllows = createPendingAllows((item) => {
  allowSentHaptic();
  const conn = liveConnection();
  if (conn) sendArmedAllow(conn, item); else sender(item);
  emit();
});

/** The app leaves the screen: everything still in its Undo time is sent now, and Undo ends. */
export function sendHeldAnswers(): void {
  store.flush();
  commitArmed();
}
/** Connected again: answers the Mac did not get are tried again. */
export const answersLinkBack = (): void => queue.linkBack();
/** An answer for this chat is on its way: it does not wait on the person any more, whatever the list says for a moment. */
export const isAnswering = (chatId: string): boolean => queue.answering(chatId);
/** The same, for a screen: every answer of the chat is off meanwhile. */
export const useAnswering = (chatId: string): boolean => useSyncExternalStore(subscribe, () => queue.answering(chatId));
/** This Mac is no longer the one in use: nothing meant for it is sent. */
export function dropHeldAnswers(): void {
  written.clear(); // first: what is written stays in that Mac's own folder
  tidies.clear();
  store.dropAll();
  cancelArmed();
  queue.dropAll();
  pressed.clear();
  failure = null;
  emit();
}

function press(items: readonly AllowSend[]): void {
  failure = null;
  for (const { requestId, sessionId } of items) {
    // A Deny still in its Undo time, or waiting for the Mac: Allow is the later word.
    if (armedNow?.key === requestId) cancelArmed();
    dropAnswer(requestId, 'allow');
    const p = shownRequest(sessionId, requestId);
    if (p) pressed.set(requestId, asked(p)); else pressed.delete(requestId);
  }
}

function touch<T>(value: T): T {
  emit();
  return value;
}

export const pendingAllows = {
  pressAllow(requestId: string, sessionId: string): boolean {
    if (!store.list().some((r) => r.requestId === requestId)) press([{ requestId, sessionId }]);
    return touch(store.pressAllow(requestId, sessionId));
  },
  pressAllowAll(items: readonly AllowSend[]): string | null {
    const armed = new Set(store.list().map((r) => r.requestId));
    press(items.filter((x) => !armed.has(x.requestId)));
    return touch(store.pressAllowAll(items));
  },
  /** Also takes back an answer that is waiting for the Mac. */
  undo(requestId: string) {
    dropAnswer(requestId);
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

/** A screen that has its own way to the Mac registers this. Used only while the app has no live connection of its own (`live.ts`). */
export function bindAllowSender(fn: (item: AllowSend) => void): void {
  sender = fn;
}

/** Tests start from an empty window. */
export function resetPendingAllows(): void {
  written.clear();
  writeAnswers();
  tidies.clear();
  writeTidies();
  store.dropAll();
  queue.dropAll();
  lingering.clear();
  cancelArmed();
  pressed.clear();
  failure = null;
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
 * Ticket 1899: with nothing armed, the line says when an answer waits for the Mac (Undo takes it back), or did not go in this chat.
 */
export function PendingAllowToast({ testID = APPROVAL_TEST_IDS.undo }: { testID?: string }) {
  const rows = useSyncExternalStore(subscribe, listSnapshot);
  const kept = useSyncExternalStore(subscribe, () => queue.list().length);
  const failed = useSyncExternalStore(subscribe, () => failure);
  const route = useApp((x) => x.route);
  const away = useApp((x) => x.conn !== 'online');
  const [, setTick] = useState(0);
  useEffect(() => {
    if (rows.length === 0) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), ALLOW_ALL_SAFE.tickMs);
    return () => clearInterval(timer);
  }, [rows.length]);
  const first = rows[0];
  if (!first) {
    if (kept > 0 && away) return <Toast note={PHONE_CHAT_V2.copy.queuedSend} onAction={() => { for (const x of queue.list()) dropAnswer(x.key); }} actionLabel={PHONE_WORDS.buttons.undo} testID="answer-waits" />;
    if (failed && route.name === 'chat' && route.id === failed.sessionId) return <Toast variant="error" note={failed.text} testID="answer-failed" />;
    return null;
  }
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
 * Ticket 1819: arming a second action (for something else) runs the first at once (its toast promised it), and leaving the screen does not cancel it:
 * the timer lives here, not in the screen, so the action still happens.
 */
type Armed = { key: string | undefined; /** The chat it answers, when it is an answer. */ chatId: string | undefined; run: () => void; timer: ReturnType<typeof setTimeout> };
let armedNow: Armed | null = null;
const armedListeners = new Set<(note: string | null) => void>();
let armedNote: string | null = null;
function setArmedNote(note: string | null): void {
  armedNote = note;
  emit();
  for (const l of armedListeners) l(note);
}
function commitArmed(): void {
  const a = armedNow;
  if (!a) return;
  clearTimeout(a.timer);
  armedNow = null;
  a.run();
  setArmedNote(null);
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
  const arm = useCallback((text: string, run: () => void, /** The request it answers and its chat, so a later Allow of it takes this back. */ of?: { key: string; chatId: string }) => {
    // Another choice (or the same tap twice) for the SAME request replaces the one still in its Undo time: only the last is sent.
    if (of && armedNow?.key === of.key) cancelArmed(); else commitArmed();
    tapHaptic();
    const entry: Armed = { key: of?.key, chatId: of?.chatId, run, timer: setTimeout(() => { if (armedNow === entry) commitArmed(); }, ms) };
    armedNow = entry;
    setArmedNote(text);
  }, [ms]);
  return { note, cancel: cancelArmed, arm };
}

/**
 * Chats he has just answered: in the Undo time, or on the way to the Mac. The list does not show them as waiting (a row that still said Allow was pressed twice);
 * Undo, or an answer that did not go, brings the row back. An answer the Mac took counts a moment longer: the Mac's own word that the chat no longer waits is a
 * separate message, and the row must not come back between the two.
 */
const LINGER_MS = 1200;
const lingering = new Set<string>();
function linger(chatId: string): void {
  lingering.add(chatId);
  setTimeout(() => { lingering.delete(chatId); emit(); }, LINGER_MS);
}
let dealtCache: { key: string; ids: ReadonlySet<string> } = { key: '', ids: new Set() };
function dealtWith(): ReadonlySet<string> {
  const ids = [...store.list().map((x) => x.sessionId), ...(armedNow?.chatId ? [armedNow.chatId] : []), ...queue.chats(), ...lingering];
  const key = [...new Set(ids)].sort().join(' ');
  if (key !== dealtCache.key) dealtCache = { key, ids: new Set(ids) };
  return dealtCache.ids;
}
export const useDealtWith = (): ReadonlySet<string> => useSyncExternalStore(subscribe, dealtWith);

/** The Undo line for Later. Nothing has been sent yet. */
export function UndoToast({ note, onUndo, testID }: { note: string | null; onUndo: () => void; testID: string }) {
  return <Toast variant="undo" note={note} onAction={onUndo} actionLabel={PHONE_WORDS.buttons.undo} testID={testID} />;
}
