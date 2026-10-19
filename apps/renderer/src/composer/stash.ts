import { DRAFT_STASH } from '#config';
import { create } from 'zustand';
import type { SavedDraft } from '../store/restoreMemory';

/**
 * ticket 358: Ctrl+S, the CLI's stash. A draft (its text in shell mode too, and its attachments) is put aside and the box is cleared;
 * Ctrl+S on an empty box brings the newest back. Per chat, newest last, `DRAFT_STASH.maxPerChat` kept, one local-storage entry per chat
 * (guarded: storage can be missing or full, the stash then lives in memory for this run).
 */
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

function load(key: string): SavedDraft[] {
  try {
    const raw = storage()?.getItem(DRAFT_STASH.keyPrefix + key);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(v) ? v.filter((d): d is SavedDraft => typeof d?.text === 'string' && Array.isArray(d.attachments)) : [];
  } catch { return []; }
}
function save(key: string, list: readonly SavedDraft[]): void {
  try {
    if (list.length === 0) storage()?.removeItem(DRAFT_STASH.keyPrefix + key);
    else storage()?.setItem(DRAFT_STASH.keyPrefix + key, JSON.stringify(list));
  } catch { /* full or blocked: kept in memory */ }
}

export const useStash = create<{ byKey: Record<string, SavedDraft[]> }>(() => ({ byKey: {} }));

const NONE: readonly SavedDraft[] = [];
export function stashed(key: string): readonly SavedDraft[] {
  const have = useStash.getState().byKey[key];
  if (have) return have;
  const list = load(key);
  if (list.length > 0) useStash.setState((s) => ({ byKey: { ...s.byKey, [key]: list } }));
  return list.length > 0 ? list : NONE;
}
/** Re-renders with this chat's stash (read from storage the first time). */
export function useStashed(key: string): readonly SavedDraft[] {
  const have = useStash((s) => s.byKey[key]);
  return have ?? stashed(key);
}

const put = (key: string, list: SavedDraft[]): void => { save(key, list); useStash.setState((s) => ({ byKey: { ...s.byKey, [key]: list } })); };

/** Puts a draft aside. The oldest goes when there are more than the cap. */
export function stashPush(key: string, d: SavedDraft): void {
  put(key, [...stashed(key), d].slice(-DRAFT_STASH.maxPerChat));
}
/** Takes the newest draft out of the stash (null when there is none). */
export function stashPop(key: string): SavedDraft | null {
  const list = stashed(key);
  const d = list.at(-1) ?? null;
  if (d) put(key, list.slice(0, -1));
  return d;
}
