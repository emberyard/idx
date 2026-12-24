import { PHONE_CHAT_V2, PHONE_REMOTE, SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { newClientId } from '@idx/protocol/client-id';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Message } from '@idx/protocol/schemas';
import { phoneTooLong } from './first-send.ts';
import { isReachabilityError, queueSend } from './thread.ts';

/**
 * IDX-1185 PH-59: messages typed while the Mac is away, kept by a storage adapter.
 * A new store with the same adapter replays them after a restart. The native app passes a file adapter;
 * the web app can pass localStorage. This module does not touch the network.
 */

export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PhoneOutbox {
  all(): Readonly<Record<string, readonly string[]>>;
  /** Append one message. A blank or a full queue is left as it is. Returns whether it was stored. */
  enqueue(sessionId: string, text: string): boolean;
  /** The queued texts for one chat, oldest first. */
  replay(sessionId: string): readonly string[];
  /** Drop the oldest queued text after it has been sent. */
  shift(sessionId: string): string | null;
  /** Chats whose send failed. A queued offline message is not a failure. */
  failed(): readonly string[];
  markFailed(sessionId: string): void;
  clearFailed(sessionId: string): void;
  subscribe(listener: () => void): () => void;
  version(): number;
}

const clean = (raw: unknown): Record<string, string[]> => {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const texts = list.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
    if (texts.length > 0) out[id] = texts;
  }
  return out;
};

export function createOutbox(storage: OutboxStorage, key: string = PHONE_WEB.outbox.key): PhoneOutbox {
  const failedKey = `${key}.failed`;
  let data = clean(read(storage, key));
  let failed = readIds(storage, failedKey);
  let rev = 0;
  const listeners = new Set<() => void>();
  const touch = (): void => { rev += 1; for (const listener of listeners) listener(); };

  const save = (): void => {
    const kept = Object.fromEntries(Object.entries(data).filter(([, list]) => list.length > 0));
    if (Object.keys(kept).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(kept));
    touch();
  };
  const saveFailed = (): void => {
    if (failed.length === 0) storage.removeItem(failedKey);
    else storage.setItem(failedKey, JSON.stringify(failed));
    touch();
  };

  return {
    all: () => data,
    enqueue(sessionId, text) {
      const prev = data[sessionId] ?? [];
      const next = queueSend(prev, text);
      if (next === prev) return false;
      data = { ...data, [sessionId]: [...next] };
      save();
      return true;
    },
    replay(sessionId) {
      return data[sessionId] ?? [];
    },
    shift(sessionId) {
      const list = data[sessionId] ?? [];
      const first = list[0];
      if (!first) return null;
      const rest = list.slice(1);
      data = rest.length > 0 ? { ...data, [sessionId]: rest } : Object.fromEntries(Object.entries(data).filter(([id]) => id !== sessionId));
      save();
      return first;
    },
    failed: () => failed,
    markFailed(sessionId) {
      if (!sessionId || failed.includes(sessionId)) return;
      failed = [...failed, sessionId];
      saveFailed();
    },
    clearFailed(sessionId) {
      if (!failed.includes(sessionId)) return;
      failed = failed.filter((id) => id !== sessionId);
      saveFailed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => rev,
  };
}

function readIds(storage: OutboxStorage, key: string): string[] {
  const raw = read(storage, key);
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === 'string' && id !== '');
}

/**
 * ticket 1874: the `clientId` of each message that may still have to be sent again, kept by the same storage as the queue, so a replay after a
 * dropped socket or a restart is the same message to the Mac. `done` once the Mac took or refused it, or the person removed it.
 */
export interface SendIds {
  idFor(sessionId: string, text: string): string;
  /** The id this message was already tried under, or null. */
  held(sessionId: string, text: string): string | null;
  done(sessionId: string, text: string): void;
}

export function createSendIds(storage: OutboxStorage, key: string): SendIds {
  type Kept = Array<[sessionId: string, text: string, id: string]>;
  const load = (): Kept => {
    const raw = read(storage, key);
    return Array.isArray(raw) ? (raw as unknown[]).filter((r): r is Kept[number] => Array.isArray(r) && r.length === 3 && r.every((x) => typeof x === 'string')) : [];
  };
  let kept = load();
  const save = (): void => {
    try {
      if (kept.length === 0) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(kept));
    } catch { /* private mode or full storage: the ids still live for this visit */ }
  };
  const find = (sessionId: string, text: string): number => kept.findIndex((r) => r[0] === sessionId && r[1] === text.trim());
  return {
    held(sessionId, text) { const at = text.trim() === '' ? -1 : find(sessionId, text); return at < 0 ? null : kept[at]![2]; },
    idFor(sessionId, text) {
      // No words (a picture alone): it is never queued to go again, and two such messages look the same here. A kept id would swallow the next one.
      if (text.trim() === '') return newClientId();
      const at = find(sessionId, text);
      if (at >= 0) return kept[at]![2];
      const id = newClientId();
      kept = [...kept, [sessionId, text.trim(), id] as Kept[number]].slice(-SEND_IDS_MAX);
      save();
      return id;
    },
    done(sessionId, text) {
      const at = find(sessionId, text);
      if (at < 0) return;
      kept = kept.filter((_, i) => i !== at);
      save();
    },
  };
}

const SEND_IDS_MAX = 100;

export const OUTBOX_QUEUE_MAX = PHONE_CHAT_V2.queueMax;

function read(storage: OutboxStorage, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * Ticket 1899: one message on its way from the phone. `queued` = kept on this phone, goes by itself when it can. `sending` = on its way now.
 * `sent` = the Mac has it and its row is about to arrive in the thread (draw it as a plain bubble). `failed` = the Mac refused it, `error`
 * says why (raw: put it through `rpcReason`); it stays until Retry or Remove.
 */
export type OutgoingState = 'queued' | 'sending' | 'sent' | 'failed';
/** A picture of a message: a JPEG file on this phone (already shrunk), and the Mac's id for it when it was put there already. */
export interface OutPicture { uri: string; id?: string | undefined }
export interface OutgoingMessage {
  /** The message's one identity, on the phone and on the Mac, for every try. */
  clientId: string;
  chatId: string;
  text: string;
  pictures: readonly OutPicture[];
  /** When it was typed (this phone's clock). */
  at: number;
  state: OutgoingState;
  /** The row it became on the Mac, once `sent`. */
  messageId?: string | undefined;
  error?: string | undefined;
  /** Set before the first try and saved: from then on the Mac may have it, so a `queued` one can no longer be taken back. */
  triedAt?: number | undefined;
  /** Ticket 1920: it waited too long to go by itself (`SEND_LATENCY.resendAheadMs`): `failed`, until the person presses Send, Edit or Remove. */
  held?: true | undefined;
  /** ticket 1904: "Send now" and "Stop and send" (absent = it waits its turn). Only while fresh, and gone after a refusal: see `PHONE_WORK.deliveryFreshMs`. */
  delivery?: SendDelivery | undefined;
  /** ticket 1904: the waiting message on the Mac this one stands for ("Send now" on it): the Mac gives that one back first, so the words go once. */
  replaces?: Replaced | undefined;
  /** Set and saved before the Mac is asked to give it back: from then on this phone may hold the only copy, so it cannot be taken back here. */
  takenAt?: number | undefined;
}
export type SendDelivery = 'now' | 'redirect';
export interface Replaced { id: string; /** Its time in the thread. */ ts: number }
/** `ok: false`: the message was not taken; the text stays in the box and `message` is the sentence to show. */
export type SendResult = { ok: true; clientId: string } | { ok: false; reason: 'empty' | 'full' | 'tooLong' | 'notKept'; message: string };

/** What the queue needs from the app: is there a connection, put a picture on the Mac, send, and (an older Mac only) did it arrive already. */
export interface SendLink {
  online(): boolean;
  /** Puts one picture of the message on the Mac and returns its id there. */
  putPicture(chatId: string, uri: string): Promise<string>;
  send(chatId: string, input: { text: string; clientId: string; attachments?: string[]; delivery?: SendDelivery }): Promise<unknown>;
  /**
   * ticket 1904: asks the Mac to give a waiting message back. `free` = it did (now or, with `again`, on an earlier try whose answer was lost).
   * `read` = the agent has read it. `kept` = it still waits there and cannot be given back. `unknown` = it could not look (this one waits).
   */
  takeBack?(chatId: string, m: Replaced, again: boolean): Promise<'free' | 'read' | 'kept' | 'unknown'>;
  /**
   * Asked before a message whose first try was cut goes again: `yes` = the Mac has it. A Mac that knows `clientId` takes a repeat once by
   * itself, so the app answers `no` there without asking; `unknown` = it could not look (the message waits).
   */
  arrived(m: OutgoingMessage, firstTryAt: number): Promise<'yes' | 'no' | 'unknown'>;
}

interface Kept extends OutgoingMessage {
  /** When the person last pressed Send on a held one: its wait counts from here. */
  freshAt?: number | undefined;
  /** When each picture with an id was put on the Mac, by uri. */
  putAt?: Readonly<Record<string, number>> | undefined;
}

export interface SendQueue {
  /** Every message not yet a row of its chat, oldest first. A new array on each change. */
  items(): readonly OutgoingMessage[];
  /** `was` only for a message kept before this queue: its id, when it was first tried (at the earliest) and when it was typed. */
  add(chatId: string, input: { text: string; pictures?: readonly OutPicture[] | undefined; delivery?: SendDelivery | undefined; replaces?: Replaced | undefined }, was?: { clientId?: string | undefined; triedAt?: number | undefined; at?: number | undefined }): SendResult;
  retry(clientId: string): void;
  /**
   * Takes a message off this phone. Null = it is on its way or there. One whose try was cut (`triedAt`) may be on the Mac already: the
   * screen says so and offers no Edit while it waits, so the same words are not sent twice by accident.
   */
  remove(clientId: string): OutgoingMessage | null;
  /** Its row is in the thread (the Mac has it): the bubble goes, whatever it said. */
  shown(clientId: string): void;
  /** Connected (again), or something changed: every waiting message is tried now. */
  kick(): void;
  /** Reads the queue of this storage (another Mac, or after a restart), or lets go of everything in memory (`null`). */
  open(storage: OutboxStorage | null): void;
  subscribe(listener: () => void): () => void;
}

const PICTURES = PHONE_REMOTE.attachments.copy;
/**
 * The Mac did not refuse the message: the connection was cut, it took too long, or the Mac asked to slow down. It goes again, same id.
 * Words are read only for an error the phone itself made ("offline"): a refusal of the Mac that names a network is still a refusal.
 */
export function sendMayRepeat(e: unknown): boolean {
  if (e instanceof RpcError) {
    if (e.code === RpcErrorCode.Closed || e.code === RpcErrorCode.Timeout) return true;
    return e.message === PICTURES.busy || (e.code === RpcErrorCode.Forbidden && /too many requests/i.test(e.message));
  }
  return isReachabilityError(e instanceof Error ? e.message : String(e));
}

/** A picture of a message is no longer on this phone: trying again cannot help. */
export class PictureGoneError extends Error {
  constructor() { super(PHONE_CONNECTION.sending.copy.pictureGone); }
}

/**
 * Ticket 1899: the one queue every message of the phone goes through, whichever screen is open. One message at a time per chat, in order;
 * chats do not wait for each other. A message is written down before it is tried, keeps one `clientId` for every try, and leaves only when
 * the Mac took it or the person removed it. A refused message stays as `failed` and does not hold the ones after it.
 */
export function createSendQueue(link: SendLink, o: { key: string; now?: () => number; newId?: () => string }): SendQueue {
  const S = PHONE_CONNECTION.sending;
  const now = o.now ?? ((): number => Date.now());
  const newId = o.newId ?? newClientId;
  let storage: OutboxStorage | null = null;
  let items: readonly Kept[] = [];
  /** What the disk holds, so an unchanged queue is not written again. */
  let saved: string | null = null;
  const listeners = new Set<() => void>();
  const running = new Set<string>();
  /** Failed tries in a row and the planned next one, per chat. */
  const waits = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> }>();
  const lingers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Bumped by `kick`: a try that was cut while the phone reconnected goes again at once. */
  let kicks = 0;
  /** Bumped by `open`: an answer for another Mac's queue is not applied to this one. */
  let gen = 0;

  const save = (): boolean => {
    if (!storage) return false;
    try {
      const kept = items.filter((m) => m.state !== 'sent').map((m) => (m.state === 'sending' ? { ...m, state: 'queued' as const } : m));
      const text = kept.length === 0 ? '' : JSON.stringify(kept);
      if (text === saved) return true;
      if (text === '') storage.removeItem(o.key);
      else storage.setItem(o.key, text);
      saved = text;
      return true;
    } catch {
      return false;
    }
  };
  const tell = (): void => { for (const l of [...listeners]) l(); };
  const put = (next: readonly Kept[]): void => { items = next; save(); tell(); };
  const patch = (id: string, over: Partial<Kept>): void => put(items.map((m) => (m.clientId === id ? { ...m, ...over } : m)));
  const find = (id: string): Kept | undefined => items.find((m) => m.clientId === id);
  const waiting = (chatId: string): number => items.filter((m) => m.chatId === chatId && m.state !== 'sent').length;
  const stopWait = (chatId: string): void => { const w = waits.get(chatId); if (w) clearTimeout(w.timer); waits.delete(chatId); };

  const tryOne = async (m: Kept, mine: () => boolean, fresh = false): Promise<'done' | 'wait'> => {
    const id = m.clientId;
    const firstTryAt = m.triedAt;
    let asked = false;
    // Ticket 1920: an old message never goes by itself (the desktop's rule). Asked again after every wait below.
    const old = (): boolean => now() - (m.freshAt ?? m.at) >= SEND_LATENCY.resendAheadMs;
    const hold = (): 'done' => {
      const tried = find(id)?.triedAt !== undefined;
      patch(id, { state: 'failed', held: true, delivery: undefined, putAt: undefined, error: tried ? `${S.copy.tooOld} ${S.copy.mayBeOnMac}` : S.copy.tooOld });
      return 'done';
    };
    patch(id, { state: 'sending', error: undefined });
    try {
      // The Mac was never asked to give the original back: it still waits there, so this stand-in just goes away.
      if (m.replaces !== undefined && m.takenAt === undefined && old()) { put(items.filter((x) => x.clientId !== id)); return 'done'; }
      if (m.replaces !== undefined) {
        const again = m.takenAt !== undefined;
        if (!again) patch(id, { takenAt: now() });
        const got = link.takeBack ? await link.takeBack(m.chatId, m.replaces, again) : 'kept';
        if (!mine()) return 'done';
        if (got === 'unknown') { patch(id, { state: 'queued' }); return 'wait'; }
        if (got === 'read') { sent(id, m.replaces.id); return 'done'; }
        // It is still in line on the Mac: that one goes, this one never existed.
        if (got === 'kept') { put(items.filter((x) => x.clientId !== id)); return 'done'; }
        patch(id, { replaces: undefined, takenAt: undefined });
      }
      if (firstTryAt !== undefined && !fresh) {
        const there = await link.arrived(m, firstTryAt);
        if (!mine()) return 'done';
        if (there === 'unknown') { patch(id, { state: 'queued' }); return 'wait'; }
        if (there === 'yes') { sent(id); return 'done'; }
      }
      if (old()) return hold();
      const attachments: string[] = [];
      for (const p of m.pictures) {
        const cur = find(id);
        const held = cur?.pictures.find((x) => x.uri === p.uri);
        const at = cur?.putAt?.[p.uri];
        if (held?.id && at !== undefined && now() - at < S.pictureFreshMs) { attachments.push(held.id); continue; }
        const there = await link.putPicture(m.chatId, p.uri);
        if (!mine()) return 'done';
        const cur2 = find(id);
        patch(id, { pictures: (cur2?.pictures ?? m.pictures).map((x) => (x.uri === p.uri ? { ...x, id: there } : x)), putAt: { ...cur2?.putAt, [p.uri]: now() } });
        attachments.push(there);
      }
      // Written down before it goes: after a crash the phone still knows the Mac may have it.
      if (find(id)?.triedAt === undefined) patch(id, { triedAt: now() });
      asked = attachments.length > 0;
      const delivery = m.delivery !== undefined && now() - m.at < PHONE_WORK.deliveryFreshMs ? m.delivery : undefined;
      const r = await link.send(m.chatId, { text: m.text, clientId: id, ...(attachments.length > 0 ? { attachments } : {}), ...(delivery ? { delivery } : {}) });
      const messageId = (r as { messageId?: unknown } | null | undefined)?.messageId;
      if (mine()) sent(id, typeof messageId === 'string' ? messageId : undefined);
      return 'done';
    } catch (e) {
      if (!mine()) return 'done';
      if (sendMayRepeat(e)) { patch(id, { state: 'queued' }); return 'wait'; }
      // A picture's id is good for one send, and a try that was cut may have used it up. The pictures are put there again and the message
      // goes under the same `clientId`: if that first try did arrive, the Mac answers with the message it has.
      if (asked && !fresh && e instanceof Error && e.message === PICTURES.expired) { patch(id, { putAt: undefined }); return tryOne(find(id)!, mine, true); }
      patch(id, { state: 'failed', error: e instanceof Error ? e.message : String(e), putAt: undefined, ...(e instanceof RpcError ? { triedAt: undefined } : {}) });
      return 'done';
    }
  };

  function sent(id: string, messageId?: string): void {
    patch(id, { state: 'sent', error: undefined, ...(messageId ? { messageId } : {}) });
    lingers.set(id, setTimeout(() => gone(id), S.sentLingerMs));
  }
  function gone(id: string): void {
    const t = lingers.get(id);
    if (t) clearTimeout(t);
    lingers.delete(id);
    const m = find(id);
    if (m && m.state !== 'sending') put(items.filter((x) => x.clientId !== id));
  }

  const run = async (chatId: string): Promise<void> => {
    if (running.has(chatId)) return;
    const g = gen;
    const mine = (): boolean => g === gen;
    running.add(chatId);
    let tries = waits.get(chatId)?.tries ?? 0;
    stopWait(chatId);
    try {
      while (mine() && link.online()) {
        const m = items.find((x) => x.chatId === chatId && x.state === 'queued');
        if (!m) return;
        const k = kicks;
        if (await tryOne(m, mine) === 'done') { tries = 0; continue; }
        if (!mine() || !link.online()) return; // the next connection tries it at once
        if (k !== kicks) continue; // reconnected while it was cut
        const wait = S.retryMs[Math.min(tries, S.retryMs.length - 1)]!;
        waits.set(chatId, { tries: tries + 1, timer: setTimeout(() => { void run(chatId); }, wait) });
        return;
      }
    } finally {
      if (mine()) running.delete(chatId);
    }
  };
  const runAll = (): void => { for (const id of new Set(items.filter((m) => m.state === 'queued').map((m) => m.chatId))) void run(id); };

  return {
    items: () => items,
    add(chatId, input, was) {
      const text = input.text.trim();
      const pictures = input.pictures ?? [];
      if (text === '' && pictures.length === 0) return { ok: false, reason: 'empty', message: '' };
      const tooLong = phoneTooLong(text);
      if (tooLong) return { ok: false, reason: 'tooLong', message: tooLong };
      // A second tap on the same waiting message is the same wish.
      const same = input.replaces === undefined ? undefined : items.find((m) => m.replaces?.id === input.replaces!.id);
      if (same) return { ok: true, clientId: same.clientId };
      if (waiting(chatId) >= OUTBOX_QUEUE_MAX) return { ok: false, reason: 'full', message: S.copy.full(OUTBOX_QUEUE_MAX) };
      const at = was?.at ?? now();
      const m: Kept = { clientId: was?.clientId ?? newId(), chatId, text, pictures: pictures.map((p) => ({ ...p })), at, state: 'queued', ...(was?.triedAt !== undefined ? { triedAt: was.triedAt } : {}), ...(input.delivery ? { delivery: input.delivery } : {}), ...(input.replaces ? { replaces: input.replaces } : {}), putAt: Object.fromEntries(pictures.filter((p) => p.id).map((p) => [p.uri, now()])) };
      const before = items;
      items = [...items, m];
      // It must be on this phone's disk before the box is cleared. Connected, it is on its way now: a full disk does not stop it.
      if (!save() && !link.online()) { items = before; return { ok: false, reason: 'notKept', message: S.copy.notKept }; }
      tell();
      void run(chatId);
      return { ok: true, clientId: m.clientId };
    },
    retry(clientId) {
      const m = find(clientId);
      if (!m || m.state === 'sending' || m.state === 'sent') return;
      // The moment "Send now" was for has passed, and an agent that refused it would refuse it again: a retry waits its turn like any message.
      if (m.state === 'failed') patch(clientId, { state: 'queued', error: undefined, delivery: undefined, held: undefined, freshAt: now() });
      stopWait(m.chatId);
      void run(m.chatId);
    },
    remove(clientId) {
      const m = find(clientId);
      if (!m || m.state === 'sending' || m.state === 'sent') return null;
      stopWait(m.chatId);
      put(items.filter((x) => x.clientId !== clientId));
      void run(m.chatId); // what waited behind it
      return m;
    },
    shown: gone,
    kick() {
      kicks += 1;
      for (const id of [...waits.keys()]) stopWait(id);
      runAll();
    },
    open(next) {
      gen += 1;
      running.clear();
      for (const id of [...waits.keys()]) stopWait(id);
      for (const t of lingers.values()) clearTimeout(t);
      lingers.clear();
      storage = next;
      saved = null;
      items = next ? readKept(read(next, o.key)) : [];
      tell();
      runAll();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The saved queue, checked field by field: a damaged row is left out, the good ones stay. */
function readKept(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Partial<Kept> | null>).flatMap((r): Kept[] => {
    if (!r || typeof r.clientId !== 'string' || typeof r.chatId !== 'string' || typeof r.text !== 'string') return [];
    const pictures = Array.isArray(r.pictures) ? r.pictures.filter((p): p is OutPicture => typeof (p as OutPicture | null)?.uri === 'string') : [];
    if (r.text === '' && pictures.length === 0) return [];
    return [{
      clientId: r.clientId, chatId: r.chatId, text: r.text, pictures, at: typeof r.at === 'number' ? r.at : 0, state: r.state === 'failed' ? 'failed' : 'queued',
      ...(typeof r.error === 'string' ? { error: r.error } : {}), ...(typeof r.triedAt === 'number' ? { triedAt: r.triedAt } : {}),
      ...(r.delivery === 'now' || r.delivery === 'redirect' ? { delivery: r.delivery } : {}), ...(typeof r.replaces?.id === 'string' && typeof r.replaces.ts === 'number' ? { replaces: { id: r.replaces.id, ts: r.replaces.ts } } : {}), ...(typeof r.takenAt === 'number' ? { takenAt: r.takenAt } : {}),
      ...(typeof r.putAt === 'object' && r.putAt !== null ? { putAt: r.putAt } : {}), ...(r.held === true ? { held: true as const } : {}), ...(typeof r.freshAt === 'number' ? { freshAt: r.freshAt } : {}),
    }];
  });
}

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * The messages of one chat that are not yet rows of its thread (`items`, drawn as bubbles), and those whose row has arrived (`there`: tell
 * the queue with `shown`). `rows` = the chat's messages as the Mac sent them.
 */
export function outgoingOf(all: readonly OutgoingMessage[], chatId: string, rows: readonly Pick<Message, 'id' | 'role' | 'clientId'>[]): { items: OutgoingMessage[]; there: OutgoingMessage[] } {
  const mine = all.filter((m) => m.chatId === chatId);
  const ids = mine.length === 0 ? NO_IDS : new Set(rows.flatMap((r) => (r.role === 'user' ? [r.id, ...(r.clientId ? [r.clientId] : [])] : [])));
  const isRow = (m: OutgoingMessage): boolean => ids.has(m.clientId) || (m.messageId !== undefined && ids.has(m.messageId));
  return { items: mine.filter((m) => !isRow(m)), there: mine.filter((m) => m.state !== 'sending' && isRow(m)) };
}
