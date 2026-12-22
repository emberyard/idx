import { SEND_LATENCY } from '#config';
import type { AttachmentRef, Message } from '../host/rpc';
import type { SendMode } from './actions';

/**
 * ticket 663: a message the person sent, shown at once as the window's own copy (Enter -> bubble in one frame) while the host takes it.
 * Taking it can mean starting the chat's CLI (a new chat, a stopped chat: 1.5 to 3 s); the bubble does not wait for that. The host's own
 * row replaces it (`visibleOutgoing` hides a copy whose row has arrived); a send that fails keeps it, `failed`, with Retry and Edit.
 * Keyed like the composer: the chat's id, or the project id (or '') for a New chat draft that has no chat yet.
 */
export interface Outgoing {
  /** ticket 1874: a uuid, sent as the message's `clientId`; the host's row carries it back. Kept across Retry. */
  id: string;
  text: string;
  attachments: AttachmentRef[];
  mode: SendMode;
  /** Wall clock (ms) when it was sent; the host stamps its row with the same clock (same Mac). */
  at: number;
  state: 'sending' | 'failed';
  /**
   * Ticket 777: this copy was already sent again on its own when a later message was typed.
   * A later message does not try it again; Retry sends the failed copies in order.
   */
  tried?: boolean;
  /** The CLI's name for the "Starting <CLI>…" line. */
  cli: string;
  /** True when the CLI has to start first (a new chat or a chat whose process is not running). */
  starting: boolean;
  error?: string | undefined;
}

export type OutgoingMap = Readonly<Record<string, readonly Outgoing[]>>;
export const NO_OUTGOING: readonly Outgoing[] = Object.freeze([]);

export const addOutgoing = (map: OutgoingMap, key: string, o: Outgoing): OutgoingMap => ({ ...map, [key]: [...(map[key] ?? []), o] });

export function removeOutgoing(map: OutgoingMap, key: string, id: string): OutgoingMap {
  const list = map[key];
  if (!list?.some((o) => o.id === id)) return map;
  const rest = list.filter((o) => o.id !== id);
  const { [key]: _gone, ...others } = map;
  return rest.length > 0 ? { ...others, [key]: rest } : others;
}

export function patchOutgoing(map: OutgoingMap, key: string, id: string, patch: Partial<Outgoing>): OutgoingMap {
  const list = map[key];
  if (!list?.some((o) => o.id === id)) return map;
  return { ...map, [key]: list.map((o) => (o.id === id ? { ...o, ...patch } : o)) };
}

/** The draft's copy moves to the chat it just created (so the bubble stays on screen when the chat view takes over). */
export function moveOutgoing(map: OutgoingMap, from: string, to: string, id: string): OutgoingMap {
  const o = map[from]?.find((x) => x.id === id);
  if (!o || from === to) return map;
  return addOutgoing(removeOutgoing(map, from, id), to, o);
}

const userText = (m: Message): string => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('').trim();

/**
 * The copies still worth showing: until the host's row for it is in the chat. A row with a `clientId` answers exactly that copy (also a
 * failed one: the host has it). A row without one (an older host, other writers) answers a sending copy by the same text, stamped no earlier
 * than `echoSkewMs` before it was sent, one row per copy, in order.
 */
export function visibleOutgoing(list: readonly Outgoing[] | undefined, messages: readonly Message[]): readonly Outgoing[] {
  if (!list || list.length === 0) return NO_OUTGOING;
  const used = new Set<string>();
  const ids = new Set(messages.flatMap((m) => (m.clientId ? [m.clientId] : [])));
  const out = list.filter((o) => {
    if (ids.has(o.id)) return false;
    if (o.state === 'failed') return true;
    const text = o.text.trim();
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.ts < o.at - SEND_LATENCY.echoSkewMs) break;
      if (m.role !== 'user' || m.clientId || used.has(m.id)) continue;
      const row = userText(m);
      // Same text, or the same text plus only whitespace (an attachment echo or a trailing newline). A longer row is a different message.
      if (row === text || (text !== '' && row.startsWith(text) && row.slice(text.length).trim() === '')) { used.add(m.id); return false; }
    }
    return true;
  });
  return out.length === list.length ? list : out;
}

/** ticket 1874: copies whose row is in their chat leave the list for good (a failed one too: the host has the message). */
export function dropArrived(map: OutgoingMap, messages: Readonly<Record<string, readonly Message[] | undefined>>): OutgoingMap {
  let out = map;
  for (const [key, list] of Object.entries(map)) {
    for (const o of list) {
      if (messages[key]?.some((m) => m.clientId === o.id)) out = removeOutgoing(out, key, o.id);
    }
  }
  return out;
}

/**
 * Ticket 1659: a failed copy is old once the chat has a user or assistant row stamped after it was sent: the chat moved on without it.
 * Old copies fold into one line above the last turn; the rest (sending ones, fresh failures) stay at the bottom.
 */
export function splitStale(shown: readonly Outgoing[], messages: readonly Message[]): { stale: readonly Outgoing[]; fresh: readonly Outgoing[] } {
  const newest = messages.reduce((t, m) => (m.role === 'user' || m.role === 'assistant') && m.ts > t ? m.ts : t, 0);
  const stale = shown.filter((o) => o.state === 'failed' && newest > o.at);
  if (stale.length === 0) return { stale: NO_OUTGOING, fresh: shown };
  return { stale, fresh: shown.filter((o) => !stale.includes(o)) };
}

/**
 * A bubble that did not go survives a reload or a quit (nothing typed is ever silently lost): the failed ones are kept per window in
 * local storage and come back as they were. A sending one is the host's business by then (it either has the row or it failed).
 */
const failedKey = (windowId: string) => `idx.outgoing.failed.${windowId}`;
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function loadFailedOutgoing(windowId: string): OutgoingMap {
  try {
    const raw = storage()?.getItem(failedKey(windowId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, Outgoing[]> = {};
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const ok = list.filter((o): o is Outgoing => !!o && typeof o === 'object' && typeof (o as Outgoing).id === 'string' && typeof (o as Outgoing).text === 'string' && Array.isArray((o as Outgoing).attachments))
        .map((o) => ({ ...o, state: 'failed' as const }));
      if (ok.length > 0) out[key] = ok;
    }
    return out;
  } catch { return {}; }
}

export function saveFailedOutgoing(windowId: string, map: OutgoingMap): void {
  const s = storage();
  if (!s) return;
  const failed: Record<string, Outgoing[]> = Object.fromEntries(Object.entries(map).map(([k, list]) => [k, list.filter((o) => o.state === 'failed')] as const).filter(([, list]) => list.length > 0));
  try {
    if (Object.keys(failed).length === 0) s.removeItem(failedKey(windowId));
    else s.setItem(failedKey(windowId), JSON.stringify(failed));
  } catch {
    // Storage full or blocked: the bubble still shows for this run. The OLD list must not stay stored as if it were current (a bubble
    // sent since would come back as Not sent after a reload and be sent twice), so it is removed, then the largest bubbles are left
    // out one by one until the rest fits.
    try { s.removeItem(failedKey(windowId)); } catch { return; }
    const rows = Object.entries(failed).flatMap(([k, list]) => list.map((o) => [k, o] as const)).sort((a, b) => b[1].text.length - a[1].text.length);
    while (rows.length > 1) {
      rows.shift();
      const fit: Record<string, Outgoing[]> = {};
      for (const [k, o] of rows) (fit[k] ??= []).push(o);
      try { s.setItem(failedKey(windowId), JSON.stringify(fit)); return; } catch { /* still too big: leave out the next largest */ }
    }
  }
}
