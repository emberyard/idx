import { DETAILS, LIFECYCLE } from '#config';
import { useSyncExternalStore } from 'react';
import { type ItemRef, parseItemRef, sameItem } from './itemRef';

/**
 * ticket 257: the Details panel's state per chat: the items kept as tabs (`pinned`), the one preview tab a single open reuses,
 * and which of them is showing (`active`). References only. One local-storage entry per chat (the same shape and rules as the
 * fold memory, ticket 245: written after a short debounce and on page hide, every access guarded, expired entries dropped), so
 * a reload, a resume or a restart brings back what was open. Opening NEVER happens here by itself: callers do it on a click or key.
 */
export interface ChatDetails { pinned: readonly ItemRef[]; preview: ItemRef | null; active: ItemRef | null }
const EMPTY: ChatDetails = Object.freeze({ pinned: Object.freeze([]) as readonly ItemRef[], preview: null, active: null });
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
    const e = JSON.parse(raw) as Entry;
    if (typeof e?.at !== 'number' || Date.now() - e.at > LIFECYCLE.restoreMaxAgeMs || !e.v || typeof e.v !== 'object') return null;
    const pinned: ItemRef[] = [];
    for (const x of Array.isArray(e.v.pinned) ? e.v.pinned : []) {
      const r = parseItemRef(x);
      if (r && !pinned.some((p) => sameItem(p, r))) pinned.push(r);
    }
    const preview = parseItemRef(e.v.preview);
    const wanted = parseItemRef(e.v.active);
    const shown = [...pinned, ...(preview ? [preview] : [])];
    const active = wanted && shown.some((s) => sameItem(s, wanted)) ? wanted : null;
    return { pinned: pinned.slice(-DETAILS.maxPinned), preview, active };
  } catch {
    return null;
  }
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
    if (v.pinned.length === 0 && !v.preview) s.removeItem(DETAILS.keyPrefix + chat);
    else s.setItem(DETAILS.keyPrefix + chat, JSON.stringify({ v, at: Date.now() } satisfies Entry));
  } catch {
    // Full or blocked storage: what is open still holds for this run.
  }
}

function commit(chat: string, next: ChatDetails): void {
  cache.set(chat, next);
  const t = pending.get(chat);
  if (t) clearTimeout(t);
  pending.set(chat, setTimeout(() => writeNow(chat), DETAILS.saveDebounceMs));
  for (const fn of listeners.get(chat) ?? []) fn();
}

const isPinned = (d: ChatDetails, r: ItemRef) => d.pinned.some((p) => sameItem(p, r));

export const detailsMemory = {
  get(chat: string): ChatDetails { return load(chat); },
  /** Every item with a tab, pinned ones first (in the order they were kept), then the preview. */
  tabs(chat: string): ItemRef[] { const d = load(chat); return [...d.pinned, ...(d.preview && !isPinned(d, d.preview) ? [d.preview] : [])]; },
  /** Show an item: a pinned one is just activated; any other takes (replaces) the preview tab. */
  open(chat: string, ref: ItemRef): void {
    const d = load(chat);
    if (isPinned(d, ref)) { if (!sameItem(d.active, ref)) commit(chat, { ...d, active: ref }); return; }
    if (sameItem(d.preview, ref) && sameItem(d.active, ref)) return;
    commit(chat, { ...d, preview: ref, active: ref });
  },
  /** Keep an item as a tab (a double click, the pin button). */
  pin(chat: string, ref: ItemRef): void {
    const d = load(chat);
    if (isPinned(d, ref)) return;
    const pinned = [...d.pinned, ref].slice(-DETAILS.maxPinned);
    commit(chat, { pinned, preview: sameItem(d.preview, ref) ? null : d.preview, active: ref });
  },
  unpin(chat: string, ref: ItemRef): void {
    const d = load(chat);
    if (!isPinned(d, ref)) return;
    commit(chat, { pinned: d.pinned.filter((p) => !sameItem(p, ref)), preview: ref, active: sameItem(d.active, ref) ? ref : d.active });
  },
  /** Close one item's tab. The tab next to it (else the preview, else nothing) becomes active. */
  close(chat: string, ref: ItemRef): void {
    const d = load(chat);
    const tabs = detailsMemory.tabs(chat);
    const at = tabs.findIndex((t) => sameItem(t, ref));
    if (at < 0) return;
    const rest = tabs.filter((_, i) => i !== at);
    const active = sameItem(d.active, ref) ? (rest[at] ?? rest[at - 1] ?? null) : d.active;
    commit(chat, { pinned: d.pinned.filter((p) => !sameItem(p, ref)), preview: sameItem(d.preview, ref) ? null : d.preview, active });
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

