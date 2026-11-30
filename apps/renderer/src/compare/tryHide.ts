import { useSyncExternalStore } from 'react';

/**
 * Lane chats belong to a try. The sidebar lists the try once. The lane chats stay reachable from the try page.
 * This module does not import the store, so the chat list can ask `isTryLane` without a cycle.
 */
export interface TryRow {
  id: string;
  projectId: string;
  task: string;
  /** How many runs the try has. The sidebar count reads this, not a renamed chat title. */
  lanes: number;
  laneSessionIds: string[];
  archived: boolean;
  keptLane: number | null;
  /** Host flag used until the lane chats are in the store. */
  needsYou: boolean;
}

let runs: TryRow[] = [];
const laneIds = new Set<string>();
let openId: string | null = null;
let rev = 0;
const subs = new Set<() => void>();

function rebuild(): void {
  laneIds.clear();
  for (const row of runs) for (const id of row.laneSessionIds) if (id) laneIds.add(id);
}

function bump(): void {
  rev += 1;
  for (const fn of subs) fn();
}

export function tryHideRev(): number {
  return rev;
}

export function isTryLane(id: string): boolean {
  return laneIds.has(id);
}

export function useTryHideRev(): number {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => rev);
}

export function setTryRuns(next: readonly TryRow[]): void {
  runs = next.map((row) => ({ ...row, laneSessionIds: [...row.laneSessionIds] }));
  rebuild();
  if (openId && !runs.some((row) => row.id === openId && !row.archived)) openId = null;
  bump();
}

/** A try just started. Opens its page. Missing fields fall back to the form that sent it. */
export function noteStarted(run: { id: string; projectId?: string | null; task?: string | null; lanes?: { sessionId?: string | null }[] | null; keptLane?: number | null; archived?: boolean | null }, fallback: { projectId: string; task: string; lanes?: number }): void {
  const ids = (run.lanes ?? []).flatMap((lane) => (lane.sessionId ? [lane.sessionId] : []));
  const row: TryRow = {
    id: run.id,
    projectId: run.projectId || fallback.projectId,
    task: (run.task || fallback.task).trim(),
    lanes: run.lanes?.length || fallback.lanes || ids.length,
    laneSessionIds: ids,
    archived: run.archived === true,
    keptLane: run.keptLane ?? null,
    needsYou: false,
  };
  runs = [row, ...runs.filter((cur) => cur.id !== row.id)];
  rebuild();
  openId = row.id;
  bump();
}

/** The host's lane ids, once a read returns them. Hidden chats stay hidden after a rename. */
export function noteLaneIds(id: string, sessionIds: readonly string[], keptLane?: number | null): void {
  const row = runs.find((cur) => cur.id === id);
  if (!row) return;
  const ids = sessionIds.filter((sid) => sid !== '');
  const sameIds = row.laneSessionIds.length === ids.length && row.laneSessionIds.every((sid, i) => sid === ids[i]);
  const sameKept = keptLane === undefined || row.keptLane === keptLane;
  if (sameIds && sameKept) return;
  runs = runs.map((cur) => cur.id === id ? { ...cur, laneSessionIds: ids, keptLane: keptLane === undefined ? cur.keptLane : keptLane } : cur);
  rebuild();
  bump();
}

/** Remove this try. The lane chats stay hidden. */
export function forgetTry(id: string): void {
  runs = runs.map((row) => row.id === id ? { ...row, archived: true } : row);
  if (openId === id) openId = null;
  bump();
}

export function showTry(id: string): void {
  if (!runs.some((row) => row.id === id && !row.archived)) return;
  if (openId === id) return;
  openId = id;
  bump();
}

export function closeTry(): void {
  if (openId === null) return;
  openId = null;
  bump();
}

export function triesFor(projectId: string): TryRow[] {
  return runs.filter((row) => row.projectId === projectId && !row.archived);
}

export function currentTryId(): string | null {
  return openId;
}

export function tryById(id: string): TryRow | undefined {
  return runs.find((row) => row.id === id);
}

/** The open try when it belongs to the project in front. */
export function useOpenTryFor(projectId: string | null): string | null {
  useTryHideRev();
  if (!projectId || !openId) return null;
  const row = runs.find((cur) => cur.id === openId);
  if (!row || row.archived || row.projectId !== projectId) return null;
  return openId;
}

/** One run's state for its try's row in the sidebar (a run is not a listed chat, so it reads its own status). */
export function laneState(x: { status?: string }): 'needs' | 'working' | 'failed' | 'quiet' {
  if (x.status === 'needs_you') return 'needs';
  return x.status === 'working' ? 'working' : x.status === 'error' ? 'failed' : 'quiet';
}

export function laneNeeds(row: TryRow, sessions: Readonly<Record<string, { status?: string } | undefined>>): boolean {
  const known = row.laneSessionIds.filter((id) => sessions[id]);
  if (known.length === 0) return row.needsYou;
  return known.some((id) => sessions[id]?.status === 'needs_you');
}

/** How many tries in this project have a run waiting on the person. */
export function tryNeedsCount(projectId: string, sessions: Readonly<Record<string, { status?: string } | undefined>>): number {
  let n = 0;
  for (const row of triesFor(projectId)) if (laneNeeds(row, sessions)) n += 1;
  return n;
}

export function resetTryHide(): void {
  runs = [];
  laneIds.clear();
  openId = null;
  bump();
}
