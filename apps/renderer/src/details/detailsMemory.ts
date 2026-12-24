import { DETAILS, LIFECYCLE } from '#config';
import { useSyncExternalStore } from 'react';
import { type ItemRef, parseItemRef, sameItem } from './itemRef';
import { isHashPicture, nextPictureNumber } from './openedTabs';

/**
 * ticket 257, reshaped by ticket 1338: the Opened pane's state per chat: the items open as tabs (in the order they were opened), which one is in
 * front (`active`), and the "Picture N" number of each open picture whose file name is a code. References only. One local-storage entry per
 * chat (the same shape and rules as the fold memory, ticket 245: written after a short debounce and on page hide, every access guarded,
 * expired entries dropped), so a reload, a resume or a restart brings back the tabs and the one in front. Opening NEVER happens here by
 * itself: callers do it on a click or key, or Follow (when switched on) does it for the running sub-agent.
 */
export interface ChatDetails {
  tabs: readonly ItemRef[]; active: ItemRef | null;
  /** ticket 1338: item id -> N in "Picture N", for open code-named pictures, numbered in the order they were opened. */
  pictures: Readonly<Record<string, number>>;
  /** ticket 267: the items shown, oldest first, and the one showing now (back / forward move it). */
  history: readonly ItemRef[]; cursor: number;
  /** ticket 268: Follow agent (off by default, per chat). Ticket 365: never remembered across a restart, so it is on only when switched on in this run. `paused` is this run only: the user opened something themselves. */
  follow: boolean; paused: boolean;
}
const NO_PICTURES: Readonly<Record<string, number>> = Object.freeze({});
const EMPTY: ChatDetails = Object.freeze({ tabs: Object.freeze([]) as readonly ItemRef[], active: null, pictures: NO_PICTURES, history: Object.freeze([]) as readonly ItemRef[], cursor: -1, follow: false, paused: false });
interface Entry { v: ChatDetails; at: number }

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};
const cache = new Map<string, ChatDetails>();
const listeners = new Map<string, Set<() => void>>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function parse(raw: string | null): ChatDetails | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as { v?: Record<string, unknown>; at?: unknown };
    if (typeof e?.at !== 'number' || Date.now() - e.at > LIFECYCLE.restoreMaxAgeMs || !e.v || typeof e.v !== 'object') return null;
    const tabs: ItemRef[] = [];
    // An entry written before ticket 1338 holds kept tabs (`pinned`) and one preview tab: both become plain tabs.
    const listed = Array.isArray(e.v.tabs) ? e.v.tabs : [...(Array.isArray(e.v.pinned) ? e.v.pinned : []), e.v.preview];
    for (const x of listed) {
      const r = parseItemRef(x);
      if (r && !tabs.some((p) => sameItem(p, r))) tabs.push(r);
    }
    const kept = tabs.slice(-DETAILS.maxTabs);
    const wanted = parseItemRef(e.v.active);
    const active = wanted && kept.some((s) => sameItem(s, wanted)) ? wanted : null;
    const pictures: Record<string, number> = {};
    const rawPics = e.v.pictures && typeof e.v.pictures === 'object' ? e.v.pictures as Record<string, unknown> : {};
    for (const t of kept) { const n = rawPics[t.id]; if (t.kind === 'file' && typeof n === 'number' && Number.isInteger(n) && n > 0) pictures[t.id] = n; }
    const history: ItemRef[] = [];
    for (const x of Array.isArray(e.v.history) ? e.v.history : []) { const r = parseItemRef(x); if (r) history.push(r); }
    const past = history.slice(-DETAILS.historyMax);
    const cursor = typeof e.v.cursor === 'number' && Number.isInteger(e.v.cursor) ? Math.min(Math.max(e.v.cursor - (history.length - past.length), -1), past.length - 1) : past.length - 1;
    return { tabs: kept, active, pictures: withPictures(kept, pictures), history: past, cursor, follow: false, paused: false };
  } catch {
    return null;
  }
}

/** Numbers every open code-named picture that has none yet, in tab order, after the highest number already given. */
function withPictures(tabs: readonly ItemRef[], had: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tabs) if (had[t.id] !== undefined) out[t.id] = had[t.id]!;
  for (const t of tabs) if (t.kind === 'file' && out[t.id] === undefined && isHashPicture(t.id)) out[t.id] = nextPictureNumber(out);
  const same = Object.keys(out).length === Object.keys(had).length && Object.keys(out).every((k) => had[k] === out[k]);
  return same ? had : out;
}

function load(chat: string): ChatDetails {
  const hit = cache.get(chat);
  if (hit) return hit;
  let got: ChatDetails | null = null;
  try { got = parse(storage()?.getItem(DETAILS.keyPrefix + chat) ?? null); } catch { got = null; }
  const v = got ?? EMPTY;
  cache.set(chat, v);
  return v;
}

function writeNow(chat: string): void {
  const t = pending.get(chat);
  if (t) { clearTimeout(t); pending.delete(chat); }
  try {
    const s = storage();
    if (!s) return;
    const v = cache.get(chat) ?? EMPTY;
    if (v.tabs.length === 0) s.removeItem(DETAILS.keyPrefix + chat);
    else s.setItem(DETAILS.keyPrefix + chat, JSON.stringify({ v: { ...v, follow: false, paused: false }, at: Date.now() } satisfies Entry));
  } catch {
    // Full or blocked storage: what is open still holds for this run.
  }
}

function commit(chat: string, next: ChatDetails): void {
  const fixed = next.pictures === withPictures(next.tabs, next.pictures) ? next : { ...next, pictures: withPictures(next.tabs, next.pictures) };
  cache.set(chat, fixed);
  const t = pending.get(chat);
  if (t) clearTimeout(t);
  pending.set(chat, setTimeout(() => writeNow(chat), DETAILS.saveDebounceMs));
  for (const fn of listeners.get(chat) ?? []) fn();
}

const isOpen = (d: ChatDetails, r: ItemRef) => d.tabs.some((p) => sameItem(p, r));

/** The user did something with the panel themselves: Follow agent steps aside until they resume it. */
const userTouch = (d: ChatDetails): ChatDetails => (d.follow && !d.paused ? { ...d, paused: true } : d);
/** Show `ref` in the history after the current place (a new item cuts off what was ahead, as in a browser). */
function pushed(d: ChatDetails, ref: ItemRef): Pick<ChatDetails, 'history' | 'cursor'> {
  if (sameItem(d.history[d.cursor], ref)) return { history: d.history, cursor: d.cursor };
  const history = [...d.history.slice(0, d.cursor + 1), ref].slice(-DETAILS.historyMax);
  return { history, cursor: history.length - 1 };
}
/** `ref` as a tab: one already open stays where it is; a new one goes at the end. Past the cap, the oldest tab not in front goes. */
function withTab(d: ChatDetails, ref: ItemRef, front: ItemRef | null): readonly ItemRef[] {
  if (isOpen(d, ref)) return d.tabs;
  const tabs = [...d.tabs, ref];
  while (tabs.length > DETAILS.maxTabs) { const i = tabs.findIndex((t) => !sameItem(t, front) && !sameItem(t, ref)); tabs.splice(i < 0 ? 0 : i, 1); }
  return tabs;
}
/** Make `ref` the tab in front (opened as a tab first when it is not one yet). */
const shown = (d: ChatDetails, ref: ItemRef): ChatDetails => ({ ...d, tabs: withTab(d, ref, ref), active: ref });

export const detailsMemory = {
  get(chat: string): ChatDetails { return load(chat); },
  /** Every open item, in the order it was opened. */
  tabs(chat: string): ItemRef[] { return [...load(chat).tabs]; },
  /** ticket 1338: the user shows an item: one already open comes to the front (no second tab); a new one opens as a tab at the end, in front. Counts as history. */
  open(chat: string, ref: ItemRef): void {
    const d = load(chat);
    if (sameItem(d.active, ref) && isOpen(d, ref)) { if (userTouch(d) !== d) commit(chat, userTouch(d)); return; }
    commit(chat, { ...userTouch(shown(d, ref)), ...pushed(d, ref) });
  },
  /** ticket 1899: another file in the place of the one in front (Next in the viewer): the same tab, so stepping through ten files leaves one tab. One already open as a tab comes to the front. */
  swap(chat: string, from: ItemRef, to: ItemRef): void {
    const d = load(chat);
    if (isOpen(d, to) || !isOpen(d, from)) { detailsMemory.open(chat, to); return; }
    commit(chat, { ...userTouch(d), tabs: d.tabs.map((t) => (sameItem(t, from) ? to : t)), active: to, ...pushed(d, to) });
  },
  /** Back (-1) or forward (+1) through the items shown. A closed item opens again as a tab. Returns the item, or null at an end. */
  go(chat: string, delta: 1 | -1): ItemRef | null {
    const d = load(chat);
    const at = d.cursor + delta;
    const ref = d.history[at];
    if (!ref) return null;
    commit(chat, { ...userTouch(shown(d, ref)), cursor: at });
    return ref;
  },
  canGo(chat: string, delta: 1 | -1): boolean { const d = load(chat); return d.history[d.cursor + delta] !== undefined; },
  /** ticket 1338: the next (+1) or previous (-1) tab comes to the front, wrapping round. Returns it, or null with fewer than two tabs. */
  step(chat: string, delta: 1 | -1): ItemRef | null {
    const d = load(chat);
    if (d.tabs.length < 2) return null;
    const n = d.tabs.length;
    const at = d.tabs.findIndex((t) => sameItem(t, d.active));
    const from = at < 0 ? (delta === 1 ? -1 : 0) : at;
    const ref = d.tabs[(((from + delta) % n) + n) % n]!;
    detailsMemory.open(chat, ref);
    return ref;
  },
  /**
   * Follow agent: the item the agent is working on now. Follow on (and not paused): it opens as a tab and comes to the front (no history entry,
   * never counted as the user's own open). Follow off or paused: nothing opens by itself. Returns whether anything changed.
   */
  followTo(chat: string, ref: ItemRef): boolean {
    const d = load(chat);
    if (!d.follow || d.paused || sameItem(d.active, ref)) return false;
    commit(chat, shown(d, ref));
    return true;
  },
  setFollow(chat: string, on: boolean): void {
    const d = load(chat);
    if (d.follow === on && !d.paused) return;
    commit(chat, { ...d, follow: on, paused: false });
  },
  resumeFollow(chat: string): void {
    const d = load(chat);
    if (d.follow && d.paused) commit(chat, { ...d, paused: false });
  },
  /** Close one item's tab. The tab to its right (else its left, else nothing) comes to the front; with no tab left the pane shows its empty state. */
  close(chat: string, ref: ItemRef): void {
    const d = load(chat);
    const at = d.tabs.findIndex((t) => sameItem(t, ref));
    if (at < 0) return;
    const rest = d.tabs.filter((_, i) => i !== at);
    const active = sameItem(d.active, ref) ? (rest[at] ?? rest[at - 1] ?? null) : d.active;
    const pictures = { ...d.pictures };
    delete pictures[ref.id];
    commit(chat, { ...userTouch(d), tabs: rest, active, pictures });
  },
  activate(chat: string, ref: ItemRef): void { detailsMemory.open(chat, ref); },
  subscribe(chat: string, fn: () => void): () => void {
    let set = listeners.get(chat);
    if (!set) { set = new Set(); listeners.set(chat, set); }
    set.add(fn);
    return () => { set!.delete(fn); if (set!.size === 0) listeners.delete(chat); };
  },
  flush(): void { for (const chat of [...pending.keys()]) writeNow(chat); },
  /** A chat that no longer exists: what was open goes with it. */
  forget(chat: string): void {
    cache.delete(chat);
    const t = pending.get(chat);
    if (t) { clearTimeout(t); pending.delete(chat); }
    try { storage()?.removeItem(DETAILS.keyPrefix + chat); } catch { /* blocked storage */ }
    for (const fn of listeners.get(chat) ?? []) fn();
  },
  /** At launch: drop the entries nobody has touched for `LIFECYCLE.restoreMaxAgeMs`. */
  sweep(): void {
    const s = storage();
    if (!s) return;
    try {
      const old: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(DETAILS.keyPrefix) && parse(s.getItem(k)) === null) old.push(k);
      }
      for (const k of old) s.removeItem(k);
    } catch { /* blocked storage */ }
  },
};

/** What is open in a chat; re-renders only when it changes. */
export function useChatDetails(chat: string | null): ChatDetails {
  return useSyncExternalStore(
    (fn) => (chat ? detailsMemory.subscribe(chat, fn) : () => {}),
    () => (chat ? detailsMemory.get(chat) : EMPTY),
  );
}

/** Tests: forget everything cached or pending in this module. */
export function resetDetailsMemoryForTests(): void {
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
  cache.clear();
  listeners.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => detailsMemory.flush());
  window.addEventListener('beforeunload', () => detailsMemory.flush());
}

