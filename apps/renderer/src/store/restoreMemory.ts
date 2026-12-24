import { LIFECYCLE } from '#config';

/**
 * Polish A: per-chat things a relaunch must bring back that the host does not own: the unsent composer draft (text and
 * attachments) and the scroll position. One local-storage entry per chat, so two windows never overwrite each other's
 * entries; writes are debounced; every access is guarded (storage can be missing, full or blocked).
 */
export type SavedAttachment =
  | { kind: 'image' | 'file' | 'dir'; path: string; name: string; size?: number }
  | { kind: 'text'; name: string; text: string };
export interface SavedDraft { text: string; attachments: SavedAttachment[] }

interface Entry<T> { v: T; at: number }

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

function read<T>(prefix: string, key: string): T | null {
  try {
    const raw = storage()?.getItem(prefix + key);
    if (!raw) return null;
    const e = JSON.parse(raw) as Entry<T>;
    // ticket 1969: a draft is the person's own words and never expires; only scroll places do.
    const stale = prefix !== LIFECYCLE.draftKeyPrefix && Date.now() - (e?.at ?? 0) > LIFECYCLE.restoreMaxAgeMs;
    if (typeof e?.at !== 'number' || stale) { storage()?.removeItem(prefix + key); return null; }
    return e.v;
  } catch {
    return null;
  }
}

function writeNow<T>(prefix: string, key: string, v: T | null): boolean {
  try {
    const s = storage();
    if (!s) return false;
    if (v === null) s.removeItem(prefix + key);
    else s.setItem(prefix + key, JSON.stringify({ v, at: Date.now() } satisfies Entry<T>));
    return true;
  } catch {
    // Full or blocked storage: the caller keeps the value pending so this run can still read it.
    return false;
  }
}

/** Debounced writes, one timer per entry; `flush` writes everything pending now (unmount, page hide). */
function createWriter(prefix: string, delayMs: number) {
  const pending = new Map<string, { v: unknown; t: ReturnType<typeof setTimeout> | null }>();
  const keep = (key: string, v: unknown) => { pending.set(key, { v, t: null }); };
  const flushOne = (key: string) => {
    const p = pending.get(key);
    if (!p) return;
    if (p.t) clearTimeout(p.t);
    pending.delete(key);
    if (!writeNow(prefix, key, p.v)) keep(key, p.v);
  };
  return {
    write(key: string, v: unknown, now = false) {
      const prev = pending.get(key);
      if (prev?.t) clearTimeout(prev.t);
      if (now) {
        pending.delete(key);
        if (!writeNow(prefix, key, v)) keep(key, v);
        return;
      }
      pending.set(key, { v, t: setTimeout(() => flushOne(key), delayMs) });
    },
    flush() { for (const key of [...pending.keys()]) flushOne(key); },
    discard() { for (const p of pending.values()) if (p.t) clearTimeout(p.t); pending.clear(); },
    peek(key: string): { v: unknown } | undefined { const p = pending.get(key); return p ? { v: p.v } : undefined; },
  };
}

const drafts = createWriter(LIFECYCLE.draftKeyPrefix, LIFECYCLE.draftSaveDebounceMs);
const scrolls = createWriter(LIFECYCLE.scrollKeyPrefix, LIFECYCLE.draftSaveDebounceMs);
/** Scroll offsets this run (read on every switch; storage is only the relaunch copy). */
const scrollCache = new Map<string, number | null>();

if (typeof window !== 'undefined') {
  // The last keystrokes before ⌘Q are not lost to the debounce.
  window.addEventListener('pagehide', () => { drafts.flush(); scrolls.flush(); });
  window.addEventListener('beforeunload', () => { drafts.flush(); scrolls.flush(); });
}

const emptyDraft = (d: SavedDraft) => d.text.trim() === '' && d.attachments.length === 0;

export const draftMemory = {
  get(key: string): SavedDraft | null {
    const p = drafts.peek(key);
    if (p) return (p.v as SavedDraft | null) ?? null;
    const d = read<SavedDraft>(LIFECYCLE.draftKeyPrefix, key);
    return d && typeof d.text === 'string' && Array.isArray(d.attachments) ? d : null;
  },
  /** Was the saved draft written within `restoreMaxAgeMs`? null = there is none. An old draft is kept, but no longer counts as activity. */
  recent(key: string): boolean | null {
    if (draftMemory.get(key) === null) return null;
    if (drafts.peek(key)) return true;
    try {
      const at = (JSON.parse(storage()?.getItem(LIFECYCLE.draftKeyPrefix + key) ?? 'null') as Entry<SavedDraft> | null)?.at;
      return typeof at === 'number' && Date.now() - at <= LIFECYCLE.restoreMaxAgeMs;
    } catch { return null; }
  },
  /** `now` writes at once (switching chats, unmount); otherwise after the debounce. */
  set(key: string, d: SavedDraft, now = false): void { drafts.write(key, emptyDraft(d) ? null : d, now); },
  flush(): void { drafts.flush(); },
};

export const scrollMemory = {
  /** From the view's top edge to the end (px) where the reader left this chat; null = at the bottom (following). */
  get(key: string): number | null {
    if (scrollCache.has(key)) return scrollCache.get(key) ?? null;
    const v = read<number>(LIFECYCLE.scrollKeyPrefix, key);
    const ok = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
    scrollCache.set(key, ok);
    return ok;
  },
  set(key: string, fromEnd: number | null): void {
    const v = fromEnd !== null && fromEnd > 0 ? Math.round(fromEnd) : null;
    if (scrollCache.get(key) === v) return;
    scrollCache.set(key, v);
    scrolls.write(key, v);
  },
  flush(): void { scrolls.flush(); },
  };

const tails = createWriter(LIFECYCLE.tailKeyPrefix, LIFECYCLE.draftSaveDebounceMs);
const tailCache = new Map<string, number | null>();
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { tails.flush(); });
  window.addEventListener('beforeunload', () => { tails.flush(); });
}

/** How many rows were mounted where a chat was left scrolled up (null = the usual tail). */
export const tailMemory = {
  get(key: string): number | null {
    if (tailCache.has(key)) return tailCache.get(key) ?? null;
    const v = read<number>(LIFECYCLE.tailKeyPrefix, key);
    const ok = typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
    tailCache.set(key, ok);
    return ok;
  },
  set(key: string, rows: number | null): void {
    if (tailCache.get(key) === rows) return;
    tailCache.set(key, rows);
    tails.write(key, rows);
  },
};

/** Tests: forget everything pending or cached in this module (local storage is cleared by the test setup). */
export function resetRestoreMemoryForTests(): void {
  drafts.discard();
  scrolls.discard();
  scrollCache.clear();
  tails.discard();
  tailCache.clear();
}
