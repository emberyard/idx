import { MASTER_CHAT } from '@idx/protocol/config-master';
import type { WorkUpdate } from '../host/rpc';
import { create } from 'zustand';

/**
 * ticket 1587 slice 6: what has reached each master chat, as digest groups, kept per master chat for this window's life (so leaving the chat and
 * coming back shows the same card), and `since` per master chat kept on this Mac (localStorage, like the other small view choices), so a restart
 * does not replay old updates. Display only: nothing here talks to the host except a read of `work.updates`, and nothing reaches the model.
 */
const KEY = 'idx.master.digestSince';

function readSince(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])));
  } catch { return {}; }
}
function writeSince(v: Record<string, number>): void { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* a failed write only forgets where we were */ } }

export interface DigestGroup { id: string; from: number; to: number; updates: WorkUpdate[] }

interface DigestState {
  since: Record<string, number>;
  groups: Record<string, DigestGroup[]>;
  /** Seen up to (ms) for a master chat; the first view starts at `now` (what happened before is not news). */
  sinceOf(sessionId: string, now: number): number;
  /** Adds updates that arrived (oldest first). Updates closer than `digestWindowMs` to the group before join it: one card, "N updates". Moves `since` past them. */
  add(sessionId: string, updates: readonly WorkUpdate[]): void;
  reset(): void;
}

export const useDigest = create<DigestState>((set, get) => ({
  since: readSince(),
  groups: {},
  sinceOf(sessionId, now) {
    const have = get().since[sessionId];
    if (have !== undefined) return have;
    const next = { ...get().since, [sessionId]: now };
    writeSince(next);
    set({ since: next });
    return now;
  },
  add(sessionId, updates) {
    if (updates.length === 0) return;
    const groups = [...(get().groups[sessionId] ?? [])];
    for (const u of updates) {
      if (groups.some((g) => g.updates.some((x) => x.id === u.id))) continue;
      const last = groups[groups.length - 1];
      if (last && u.at - last.to <= MASTER_CHAT.digestWindowMs) groups[groups.length - 1] = { ...last, to: u.at, updates: [...last.updates, u] };
      else groups.push({ id: u.id, from: u.at, to: u.at, updates: [u] });
    }
    const newest = Math.max(...updates.map((u) => u.at));
    const since = { ...get().since, [sessionId]: Math.max(get().since[sessionId] ?? 0, newest) };
    writeSince(since);
    set({ groups: { ...get().groups, [sessionId]: groups.slice(-MASTER_CHAT.digest.groupsShown) }, since });
  },
  reset() { set({ since: readSince(), groups: {} }); },
}));
