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
    if (typeof e?.at !== 'number' || Date.now() - e.at > LIFECYCLE.restoreMaxAgeMs) { storage()?.removeItem(prefix + key); return null; }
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
  /** `now` writes at once (switching chats, unmount); otherwise after the debounce. */
  set(key: string, d: SavedDraft, now = false): void { drafts.write(key, emptyDraft(d) ? null : d, now); },
  flush(): void { drafts.flush(); },
};

/** ticket 1868: told in the same window; other windows hear the storage event. */
export const RETURNED_EVENT = 'idx:returned';
/**
 * ticket 1868: a message the host gave back (it hands each out once), one entry per chat, apart from the draft: an open box writes its own content
 * over the draft, so it could erase a text it had never shown. The box of that chat takes the entry, here or in another window.
 */
export const returnedMemory = {
  /** True when it is written down. The same text again (read once more after a reload) is not stored twice. */
  add(chat: string, text: string): boolean {
    const before = read<string>(LIFECYCLE.returnedKeyPrefix, chat);
    const saved = writeNow(LIFECYCLE.returnedKeyPrefix, chat, !before ? text : before === text || before.startsWith(`${text}\n`) ? before : `${text}\n${before}`);
    window.dispatchEvent(new CustomEvent(RETURNED_EVENT, { detail: chat }));
    return saved;
  },
  take(chat: string): string | null {
    const text = read<string>(LIFECYCLE.returnedKeyPrefix, chat);
    if (text !== null) writeNow(LIFECYCLE.returnedKeyPrefix, chat, null);
    return text;
  },
};

export const scrollMemory = {
  /** Distance from the bottom (px) the reader left this chat at; null = at the bottom (following). */
  get(key: string): number | null {
    if (scrollCache.has(key)) return scrollCache.get(key) ?? null;
    const v = read<number>(LIFECYCLE.scrollKeyPrefix, key);
    const ok = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
    scrollCache.set(key, ok);
    return ok;
  },
  set(key: string, fromBottom: number | null): void {
    const v = fromBottom !== null && fromBottom > 0 ? Math.round(fromBottom) : null;
    if (scrollCache.get(key) === v) return;
    scrollCache.set(key, v);
    scrolls.write(key, v);
  },
  flush(): void { scrolls.flush(); },
  };

/** Tests: forget everything pending or cached in this module (local storage is cleared by the test setup). */
export function resetRestoreMemoryForTests(): void {
  drafts.discard();
  scrolls.discard();
  scrollCache.clear();
}
