import { cursorOf } from './reduce';
import { HISTORY } from '#config';
import { ancestorsOf } from '../chat/earlierChain';
import { lastSeenRow } from '../chat/longChat';
import { runningWork } from '../chat/jobs';
import { currentTryId, tryById } from '../compare/tryHide';
import type { Message } from '../host/rpc';
import { usePrefs } from '../theme/prefs';
import { waitCauseOf } from './needsYou';
import { draftMemory, scrollMemory } from './restoreMemory';
import { selectActiveSessionId } from './selectors';
import type { IdxState, IdxStore } from './store';

/*
 * ticket 1901: a chat that was open or worked in the background keeps every row it ever got in this window's memory. When nobody looks at it
 * for a while its older rows are dropped and `history.hasMore` is set, so it is held exactly as a chat that was just opened: the newest pages,
 * and scrolling up reads the rest from the host. Nothing stored is touched.
 */

const T = HISTORY.trim;
const KEEP_ROWS = T.keepPages * HISTORY.pageSize;

/** A row that starts a turn. */
const startsTurn = (m: Message): boolean => m.role === 'user' && m.parentToolUseId === undefined && !m.parts.some((p) => p.type === 'tool_result');

/**
 * How many of the oldest rows may go (0 = leave the chat alone). The newest `keepPages` stay; the cut moves back to the last row the person saw and to the
 * start of that turn when those are within `reachPages`. Every row that goes is strictly older than every row that stays: the next page is
 * asked for by the time of the oldest row kept, so a row at the same time or out of order would never come back.
 */
export function rowsToDrop(list: readonly Message[], seenId: string | null): number {
  let cut = list.length - KEEP_ROWS;
  if (cut < HISTORY.pageSize) return 0;
  const reach = Math.max(0, list.length - T.reachPages * HISTORY.pageSize);
  if (seenId !== null) {
    const seen = list.findLastIndex((m) => m.id === seenId);
    if (seen >= reach && seen < cut) cut = seen;
  }
  for (let i = cut; i >= reach; i--) if (startsTurn(list[i]!)) { cut = i; break; }
  const newestBefore = new Array<number>(cut + 1);
  newestBefore[0] = -Infinity;
  for (let i = 0; i < cut; i++) newestBefore[i + 1] = Math.max(newestBefore[i]!, list[i]!.ts);
  let oldestKept = Infinity;
  for (let i = cut; i < list.length; i++) oldestKept = Math.min(oldestKept, list[i]!.ts);
  while (cut > 0 && newestBefore[cut]! >= oldestKept) { cut--; oldestKept = Math.min(oldestKept, list[cut]!.ts); }
  return cut < HISTORY.pageSize ? 0 : cut;
}

/** The chats drawn in this window: the one in front, every chat open in a column (of any project), the runs of an open try, and the earlier chats those go on from. */
export function chatsShown(s: IdxState): Set<string> {
  const out = new Set<string>();
  const front = selectActiveSessionId(s);
  if (front) out.add(front);
  for (const c of Object.values(s.columns)) for (const id of c.slots) if (id) out.add(id);
  const run = currentTryId();
  for (const id of (run ? tryById(run)?.laneSessionIds : undefined) ?? []) out.add(id);
  for (const id of [...out]) for (const earlier of ancestorsOf(s, id)) out.add(earlier);
  return out;
}

/** True while a chat's rows are in use although it is not on screen. The cheap facts first: a pass asks this for every long chat. */
export function rowsInUse(s: IdxState, id: string): boolean {
  const x = s.sessions[id];
  // Working, or waiting on the person (a request, a question, an error to answer). ticket 1975: a working chat whose page this window never
  // read holds only what arrived as events: it may be cut too (opening it reads a page), or an overnight run grows without end.
  const neverRead = s.messagesLoad[id] === undefined && s.history[id] === undefined;
  if (x && x.status !== 'idle' && x.status !== 'done' && !(x.status === 'working' && neverRead)) return true;
  if ((s.permissions[id]?.length ?? 0) > 0 || (x !== undefined && waitCauseOf(s, x) !== null)) return true;
  if (s.activity[id] !== undefined || (s.sending[id] ?? 0) > 0) return true;
  // Something not sent, or not read by the agent yet.
  if ((s.outgoing[id]?.length ?? 0) > 0 || (s.composerDrafts[id] ?? '').trim() !== '') return true;
  const list = s.messages[id] ?? [];
  if (list.some((m) => m.queued === true || m.paused !== undefined)) return true;
  // Work it left running is counted, and stopped, from its rows.
  if (runningWork(list).length > 0) return true;
  const prefs = usePrefs.getState();
  // "Come back to this" ends with the person's next message, and a spend the person set is measured over the rows since.
  if (prefs.turnMarks[id]?.flagAt !== undefined) return true;
  // Left scrolled up: the place is a distance from the end, so the rows down to it stay.
  return scrollMemory.get(id) !== null || draftMemory.get(id) !== null;
}

/** Its rows are not being read from the host right now (a page landing on a cut list would leave a gap). */
const settled = (s: IdxState, id: string): boolean => {
  const load = s.messagesLoad[id];
  return load === undefined || (load.status === 'ready' && s.history[id] !== undefined && !s.history[id].loadingOlder);
};

/** One look at every chat. `awaySince` = when each long chat was first found off screen and quiet; `busy` = being read again after a reconnect. */
export function trimPass(store: IdxStore, awaySince: Map<string, number>, now: number, busy: (id: string) => boolean = () => false): void {
  const s = store.getState();
  if (s.connection !== 'open') return;
  const shown = chatsShown(s);
  const drop = new Map<string, number>();
  for (const id of awaySince.keys()) if (!s.messages[id]) awaySince.delete(id);
  for (const [id, list] of Object.entries(s.messages)) {
    if (list.length < KEEP_ROWS + HISTORY.pageSize || shown.has(id) || busy(id) || !settled(s, id) || rowsInUse(s, id)) { awaySince.delete(id); continue; }
    const since = awaySince.get(id);
    if (since === undefined) { awaySince.set(id, now); continue; }
    if (now - since < T.awayMs) continue;
    const n = rowsToDrop(list, lastSeenRow(id));
    if (n > 0) drop.set(id, n);
  }
  if (drop.size === 0) return;
  store.setState((st) => {
    const messages = { ...st.messages };
    const history = { ...st.history };
    for (const [id, n] of drop) {
      messages[id] = s.messages[id]!.slice(n);
      // A chat that was never opened has no page yet: opening it reads one.
      if (history[id]) history[id] = { hasMore: true, loadingOlder: false, cursor: cursorOf(messages[id]!) };
    }
    return { messages, history };
  });
}

/** Starts the timer for one window; returns its stop. */
export function startHistoryTrim(store: IdxStore, busy?: (id: string) => boolean): () => void {
  const awaySince = new Map<string, number>();
  const timer = setInterval(() => trimPass(store, awaySince, Date.now(), busy), T.checkMs);
  // A visit between two looks counts as a visit.
  const off = store.subscribe((s, was) => {
    if (awaySince.size === 0 || (s.activeProjectId === was.activeProjectId && s.activeSessionByProject === was.activeSessionByProject && s.columns === was.columns)) return;
    for (const id of [...chatsShown(was), ...chatsShown(s)]) awaySince.delete(id);
  });
  return () => { clearInterval(timer); off(); };
}
