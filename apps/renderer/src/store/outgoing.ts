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
  /** ticket 2023: handed to the service: it cannot be taken back, so no Waiting and no Edit while it is on its way. */
  handed?: boolean | undefined;
  /** ticket 1925: send and move on: the draft it was typed in, where the copy comes back if the window goes before the chat exists. */
  place?: string;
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
 * A bubble survives a reload, a quit or a crash (nothing typed is ever silently lost): every one the host's row has not answered yet is
 * kept per window in local storage, a sending one too, and comes back as Not sent. Nothing is sent again on its own; Retry keeps the same
 * id, so a message the host already has is never run twice.
 */
const FAILED_PREFIX = 'idx.outgoing.failed.';
const failedKey = (windowId: string) => `${FAILED_PREFIX}${windowId}`;
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function loadFailedOutgoing(windowId: string): OutgoingMap {
  try {
    const raw = storage()?.getItem(failedKey(windowId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, Outgoing[]> = {};
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      for (const o of list as Outgoing[]) {
        if (!o || typeof o !== 'object' || typeof o.id !== 'string' || typeof o.text !== 'string' || !Array.isArray(o.attachments)) continue;
        // A move-on draft's own key is shown nowhere: the copy goes back to the draft it was typed in.
        const at = key.startsWith('moveon:') && typeof o.place === 'string' ? o.place : key;
        (out[at] ??= []).push({ ...o, state: 'failed' });
      }
    }
    return out;
  } catch { return {}; }
}

export function saveFailedOutgoing(windowId: string, map: OutgoingMap): void {
  const s = storage();
  if (!s) return;
  try {
    if (Object.keys(map).length === 0) s.removeItem(failedKey(windowId));
    else s.setItem(failedKey(windowId), JSON.stringify(map));
  } catch {
    // Storage full or blocked: the bubble still shows for this run. The OLD list must not stay stored as if it were current (a bubble
    // sent since would come back as Not sent after a reload and be sent twice), so it is removed, then the largest bubbles are left
    // out one by one until the rest fits.
    try { s.removeItem(failedKey(windowId)); } catch { return; }
    const rows = Object.entries(map).flatMap(([k, list]) => list.map((o) => [k, o] as const)).sort((a, b) => b[1].text.length - a[1].text.length);
    while (rows.length > 1) {
      rows.shift();
      const fit: Record<string, Outgoing[]> = {};
      for (const [k, o] of rows) (fit[k] ??= []).push(o);
      try { s.setItem(failedKey(windowId), JSON.stringify(fit)); return; } catch { /* still too big: leave out the next largest */ }
    }
  }
}

/** The part of the browser's lock manager used here (each open window holds one lock; it goes when the window goes, also in a crash). */
export interface WindowLocks {
  request(name: string, cb: () => Promise<unknown>): Promise<unknown>;
  query(): Promise<{ held?: Array<{ name?: string }> }>;
}
const windowLocks = (): WindowLocks | null => (typeof navigator !== 'undefined' && 'locks' in navigator ? (navigator.locks as unknown as WindowLocks) : null);

/**
 * ticket 1891: failed messages are kept under the window's id, and after a restart a window can have a new id: nothing read the old list
 * again. Take over the lists of windows that no longer exist. Every window holds a lock with its id, so an open window's list is never
 * taken; without the lock manager nothing is taken. Returns the messages taken; the old lists are removed only after `keep` stored them.
 */
export async function adoptFailedOutgoing(windowId: string, keep: (found: OutgoingMap) => void, locks: WindowLocks | null = windowLocks()): Promise<number> {
  const s = storage();
  if (!s || !locks) return 0;
  const held = new Set(((await locks.query()).held ?? []).map((l) => l.name));
  if (!held.has(failedKey(windowId))) return 0;
  const gone: string[] = [];
  for (let i = 0; i < s.length; i += 1) {
    const k = s.key(i);
    if (k?.startsWith(FAILED_PREFIX) && !held.has(k)) gone.push(k);
  }
  const found: Record<string, Outgoing[]> = {};
  const seen = new Set<string>();
  for (const k of gone) {
    for (const [chat, list] of Object.entries(loadFailedOutgoing(k.slice(FAILED_PREFIX.length)))) {
      for (const o of list) if (!seen.has(o.id)) { seen.add(o.id); (found[chat] ??= []).push(o); }
    }
  }
  if (seen.size > 0) {
    for (const list of Object.values(found)) list.sort((a, b) => a.at - b.at);
    keep(found);
    // Stored under this window first: a message is removed from the old list only when it is safe in the new one.
    const now = new Set(Object.values(loadFailedOutgoing(windowId)).flat().map((o) => o.id));
    if (![...seen].every((id) => now.has(id))) return 0;
  }
  for (const k of gone) s.removeItem(k);
  return seen.size;
}

/** Says "this window is open" for as long as it is. */
export function holdFailedOutgoing(windowId: string, locks: WindowLocks | null = windowLocks()): void {
  void locks?.request(failedKey(windowId), () => new Promise(() => { /* held until the window closes */ })).catch(() => { /* no lock: this window's list is just not protected */ });
}
