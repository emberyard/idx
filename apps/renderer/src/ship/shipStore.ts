import { useSyncExternalStore } from 'react';

/**
 * ticket 1166 (lane E): what the ship UI remembers in this window, per chat: which sheet is open, whether the checks list is unfolded, the
 * commit this window made (so the card never says "committed" for a commit it cannot account for), a turn that was undone, and the files
 * the Changes view reverted. Plain external store (no change to the app store). Nothing here is sent anywhere.
 */
import type { GitStatus } from '@idx/protocol/schemas';

export type SheetKind = 'commit' | 'ship' | 'fix' | 'rerun';

export interface ShipUi {
  sheet: SheetKind | null;
  /** ticket 1940: the result block (its turn's message id) whose button opened the sheet; null = the newest block draws it. */
  sheetAt: string | null;
  /** The last `git.status` read for this chat: an older result block offers Commit when it lists one of that reply's files. */
  git: GitStatus | null;
  checksOpen: boolean;
  /** The commit made from this window; checked against `git.status` before it is shown. */
  committed: { sha: string; branch: string } | null;
  /** The files that commit took (repo-relative), so the card can say which ones it left out. `null` = not known. */
  committedPaths: readonly string[] | null;
  /** Turns undone from the card: message id -> files put back and the undo id for "Undo the undo". */
  undone: Readonly<Record<string, { files: number; undoId: string | null }>>;
  /** Files reverted in the Changes view, per turn message id (lane D calls `markReverted`). */
  reverted: Readonly<Record<string, readonly string[]>>;
  /** When the failure was last sent to the agent from here, and whether that fix turn has been seen running (the row says "waiting for the agent" until it ends). */
  fixSentAt: number | null;
  fixSeenRunning: boolean;
  /** Bumped when the host refused a plan: the open sheet reads a fresh plan, and says why (never a silent retry). */
  planNonce: number;
  notice: string | null;
  /** Bumped to make the card and bar read git again (after a commit, an undo, a push). */
  nonce: number;
}

const EMPTY: ShipUi = { sheet: null, sheetAt: null, git: null, checksOpen: false, committed: null, committedPaths: null, undone: {}, reverted: {}, fixSentAt: null, fixSeenRunning: false, planNonce: 0, notice: null, nonce: 0 };
let all: Readonly<Record<string, ShipUi>> = {};
const subs = new Set<() => void>();
const mounted = new Map<string, number>();

function set(sessionId: string, f: (s: ShipUi) => ShipUi): void {
  all = { ...all, [sessionId]: f(all[sessionId] ?? EMPTY) };
  subs.forEach((s) => s());
}
const subscribe = (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; };

export const getShipUi = (sessionId: string): ShipUi => all[sessionId] ?? EMPTY;
export function useShipUi(sessionId: string): ShipUi {
  return useSyncExternalStore(subscribe, () => all[sessionId] ?? EMPTY, () => EMPTY);
}

export const openSheet = (sessionId: string, sheet: SheetKind, at: string | null = null): void => set(sessionId, (s) => ({ ...s, sheet, sheetAt: at, notice: null }));
export const noteGit = (sessionId: string, git: GitStatus | null): void => set(sessionId, (s) => (JSON.stringify(s.git) === JSON.stringify(git) ? s : { ...s, git }));
export const replan = (sessionId: string, notice: string): void => set(sessionId, (s) => ({ ...s, planNonce: s.planNonce + 1, notice }));
export const closeSheet = (sessionId: string): void => set(sessionId, (s) => (s.sheet === null ? s : { ...s, sheet: null }));
export const setChecksOpen = (sessionId: string, open: boolean): void => set(sessionId, (s) => ({ ...s, checksOpen: open }));
export const setCommitted = (sessionId: string, c: ShipUi['committed'], paths: readonly string[] | null = null): void => set(sessionId, (s) => ({ ...s, committed: c, committedPaths: c === null ? null : paths, nonce: s.nonce + 1 }));
export const refreshShip = (sessionId: string): void => set(sessionId, (s) => ({ ...s, nonce: s.nonce + 1 }));
export const markUndone = (sessionId: string, messageId: string, v: { files: number; undoId: string | null } | null): void =>
  set(sessionId, (s) => { const undone = { ...s.undone }; if (v) undone[messageId] = v; else delete undone[messageId]; return { ...s, undone, nonce: s.nonce + 1 }; });
export const markFixSent = (sessionId: string): void => set(sessionId, (s) => ({ ...s, fixSentAt: Date.now(), fixSeenRunning: false, nonce: s.nonce + 1 }));
/** The fix turn started (`running`) or ended after having run: the "waiting for the agent" line follows. */
export function observeFixTurn(sessionId: string, running: boolean): void {
  const s = all[sessionId];
  if (!s || s.fixSentAt === null) return;
  if (running && !s.fixSeenRunning) set(sessionId, (x) => ({ ...x, fixSeenRunning: true }));
  else if (!running && s.fixSeenRunning) set(sessionId, (x) => ({ ...x, fixSentAt: null, fixSeenRunning: false }));
}
/** Lane D (the Changes view) calls this after a file or hunk revert so the card can say "1 reverted". */
export const markReverted = (sessionId: string, messageId: string, path: string, on = true): void =>
  set(sessionId, (s) => {
    const cur = new Set(s.reverted[messageId] ?? []);
    if (on) cur.add(path); else cur.delete(path);
    return { ...s, reverted: { ...s.reverted, [messageId]: [...cur] } };
  });

/** A ship bar (the Changes view's) is on screen for this chat: it shows the sheets, so the chat column does not. */
export function registerShipBar(sessionId: string): () => void {
  mounted.set(sessionId, (mounted.get(sessionId) ?? 0) + 1);
  subs.forEach((s) => s());
  return () => { mounted.set(sessionId, Math.max(0, (mounted.get(sessionId) ?? 1) - 1)); subs.forEach((s) => s()); };
}
export const hasShipBar = (sessionId: string): boolean => (mounted.get(sessionId) ?? 0) > 0;
export function useHasShipBar(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => (mounted.get(sessionId) ?? 0) > 0, () => false);
}

/** The chat header is saying this chat's branch in words, so the Changes row need not (a popped-out window has no header). */
const named = new Map<string, number>();
export function registerHeaderBranch(sessionId: string): () => void {
  named.set(sessionId, (named.get(sessionId) ?? 0) + 1);
  subs.forEach((s) => s());
  return () => { named.set(sessionId, Math.max(0, (named.get(sessionId) ?? 1) - 1)); subs.forEach((s) => s()); };
}
export function useHasHeaderBranch(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => (named.get(sessionId) ?? 0) > 0, () => false);
}

/** Tests only. */
export function resetShipStore(): void { all = {}; mounted.clear(); named.clear(); subs.forEach((s) => s()); }
