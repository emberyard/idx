import { DETAIL_LEVEL_IDS, type DetailLevelId, FOLDS, LIFECYCLE } from '#config';
import { useSyncExternalStore } from 'react';

/**
 * ticket 245: what the user opened or closed by hand, per scope (a chat id for the transcript; a project id later for Files and
 * Diff). Only the user's own clicks are stored, as exceptions on top of each fold's default (and, from ticket 247, the chat's
 * Detail level). One local-storage entry per scope, written after a short debounce and on page hide; every access is guarded
 * (storage can be missing, full or blocked: the state then lives in memory for this run).
 *
 * Fold ids are the ids that already exist (work-<first message id>, the tool_use id, a notice's message id, a file path), so
 * they survive resume and reload and are shared with the detail panel design (item ids are the same tool_use ids).
 */
export interface ScopeFolds { open: Readonly<Record<string, boolean>>; /** ticket 247: this chat's own Detail level (absent = the Settings default). */ level?: DetailLevelId }
const EMPTY: ScopeFolds = Object.freeze({ open: Object.freeze({}) });

interface Entry { v: ScopeFolds; at: number }

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

const cache = new Map<string, ScopeFolds>();
const listeners = new Map<string, Set<() => void>>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function parse(raw: string | null): ScopeFolds | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as Entry;
    if (typeof e?.at !== 'number' || Date.now() - e.at > LIFECYCLE.restoreMaxAgeMs) return null;
    const open: Record<string, boolean> = {};
    if (e.v && typeof e.v === 'object' && e.v.open && typeof e.v.open === 'object') {
      for (const [k, x] of Object.entries(e.v.open)) if (typeof x === 'boolean') open[k] = x;
    }
    const level = (DETAIL_LEVEL_IDS as readonly unknown[]).includes((e.v as ScopeFolds | undefined)?.level) ? (e.v as ScopeFolds).level : undefined;
    return level ? { open, level } : { open };
  } catch {
    return null;
  }
}

function load(scope: string): ScopeFolds {
  const hit = cache.get(scope);
  if (hit) return hit;
  let got: ScopeFolds | null = null;
  try { got = parse(storage()?.getItem(FOLDS.keyPrefix + scope) ?? null); } catch { got = null; }
  const v = got ?? EMPTY;
  cache.set(scope, v);
  return v;
}

function writeNow(scope: string): void {
  const t = pending.get(scope);
  if (t) { clearTimeout(t); pending.delete(scope); }
  try {
    const s = storage();
    if (!s) return;
    const v = cache.get(scope) ?? EMPTY;
    if (Object.keys(v.open).length === 0 && !v.level) s.removeItem(FOLDS.keyPrefix + scope);
    else s.setItem(FOLDS.keyPrefix + scope, JSON.stringify({ v, at: Date.now() } satisfies Entry));
  } catch {
    // Full or blocked storage: the folds still hold for this run.
  }
}

function commit(scope: string, next: ScopeFolds): void {
  cache.set(scope, next);
  const t = pending.get(scope);
  if (t) clearTimeout(t);
  pending.set(scope, setTimeout(() => writeNow(scope), FOLDS.saveDebounceMs));
  for (const fn of listeners.get(scope) ?? []) fn();
}

/** Keep the newest ids when a chat has more folds than the cap (object key order = the order they were first set). */
function capped(open: Record<string, boolean>): Record<string, boolean> {
  const keys = Object.keys(open);
  if (keys.length <= FOLDS.maxEntriesPerChat) return open;
  return Object.fromEntries(keys.slice(keys.length - FOLDS.maxEntriesPerChat).map((k) => [k, open[k]!]));
}

export const foldMemory = {
  /** The user's own state for a fold: true / false, or undefined when they never touched it (the default applies). */
  get(scope: string, id: string): boolean | undefined { return load(scope).open[id]; },
  /** Every fold of the scope the user touched. */
  all(scope: string): Readonly<Record<string, boolean>> { return load(scope).open; },
  set(scope: string, id: string, open: boolean): void {
    const cur = load(scope);
    if (cur.open[id] === open) return;
    const { [id]: _drop, ...rest } = cur.open;
    commit(scope, { ...cur, open: capped({ ...rest, [id]: open }) });
  },
  /** Many at once (Expand all / Collapse all / a Detail level change). */
  setMany(scope: string, ids: readonly string[], open: boolean): void {
    const cur = load(scope);
    if (ids.every((id) => cur.open[id] === open)) return;
    const next = { ...cur.open };
    for (const id of ids) { delete next[id]; next[id] = open; }
    commit(scope, { ...cur, open: capped(next) });
  },
  /** Forget the user's own state (the defaults apply again). Returns what was there, for Undo. */
  clear(scope: string, ids?: readonly string[]): Readonly<Record<string, boolean>> {
    const cur = load(scope);
    if (Object.keys(cur.open).length === 0) return cur.open;
    if (!ids) commit(scope, cur.level ? { open: EMPTY.open, level: cur.level } : EMPTY);
    else {
      const next = { ...cur.open };
      for (const id of ids) delete next[id];
      commit(scope, { ...cur, open: next });
    }
    return cur.open;
  },
  /** Put back a snapshot taken by `all` / `clear`. */
  restore(scope: string, open: Readonly<Record<string, boolean>>): void { commit(scope, { ...load(scope), open: capped({ ...open }) }); },
  /** This chat's own Detail level, or undefined (the Settings default applies). */
  level(scope: string): DetailLevelId | undefined { return load(scope).level; },
  /** A level change resets the chat's own clicks (the level is the baseline). Returns the previous state for Undo. */
  setLevel(scope: string, level: DetailLevelId | null): ScopeFolds {
    const prev = load(scope);
    commit(scope, level ? { open: EMPTY.open, level } : EMPTY);
    return prev;
  },
  /** Put back a whole state taken by `setLevel`. */
  restoreAll(scope: string, state: ScopeFolds): void { commit(scope, { open: capped({ ...state.open }), ...(state.level ? { level: state.level } : {}) }); },
  subscribe(scope: string, fn: () => void): () => void {
    let set = listeners.get(scope);
    if (!set) { set = new Set(); listeners.set(scope, set); }
    set.add(fn);
    return () => { set!.delete(fn); if (set!.size === 0) listeners.delete(scope); };
  },
  /** Page hide / unmount: nothing pending is lost. */
  flush(): void { for (const scope of [...pending.keys()]) writeNow(scope); },
  /** A chat that no longer exists: its remembered folds go with it. */
  forget(scope: string): void {
    cache.delete(scope);
    const t = pending.get(scope);
    if (t) { clearTimeout(t); pending.delete(scope); }
    try { storage()?.removeItem(FOLDS.keyPrefix + scope); } catch { /* blocked storage */ }
    for (const fn of listeners.get(scope) ?? []) fn();
  },
  /** At launch: drop the entries nobody has touched for `LIFECYCLE.restoreMaxAgeMs`. */
  sweep(): void {
    const s = storage();
    if (!s) return;
    try {
      const old: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(FOLDS.keyPrefix) && parse(s.getItem(k)) === null) old.push(k);
      }
      for (const k of old) s.removeItem(k);
    } catch { /* blocked storage */ }
  },
  /** Drop every remembered scope that is not in `live` (deleted chats). Expired entries are dropped when read. */
  prune(live: ReadonlySet<string>): void {
    const s = storage();
    if (!s) return;
    try {
      const gone: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(FOLDS.keyPrefix) && !live.has(k.slice(FOLDS.keyPrefix.length))) gone.push(k);
      }
      for (const k of gone) s.removeItem(k);
    } catch { /* blocked storage */ }
  },
};

/** The user's own state of one fold; undefined while untouched. Re-renders only when this fold's own value changes. */
export function useFoldMemory(scope: string | null, id: string): boolean | undefined {
  return useSyncExternalStore(
    (fn) => (scope ? foldMemory.subscribe(scope, fn) : () => {}),
    () => (scope ? foldMemory.get(scope, id) : undefined),
  );
}

/** This chat's own Detail level (undefined = the Settings default). Re-renders only when it changes. */
export function useFoldLevel(scope: string | null): DetailLevelId | undefined {
  return useSyncExternalStore(
    (fn) => (scope ? foldMemory.subscribe(scope, fn) : () => {}),
    () => (scope ? foldMemory.level(scope) : undefined),
  );
}

/** Tests: forget everything cached or pending in this module (local storage is cleared by the test setup). */
export function resetFoldMemoryForTests(): void {
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
  cache.clear();
  listeners.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => foldMemory.flush());
  window.addEventListener('beforeunload', () => foldMemory.flush());
}
