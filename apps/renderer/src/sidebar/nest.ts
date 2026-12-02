import { useSyncExternalStore } from 'react';
import type { Session } from '../host/rpc';
import { type OneChatFacts, waitCauseOf } from '../store/needsYou';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 1329: which chat is a worker of which lead chat, and the fold of a parent row in the sidebar.
 * A worker is listed under its lead and nowhere else in the project lists. A try's runs fold the same way (compare/TryRows).
 * This module does not import the store, so the lists can ask it without a cycle (the same shape as compare/tryHide).
 */
export interface WorkerLink { childId: string; mainId: string; sessionId: string; task?: string | undefined }

let byLead = new Map<string, string[]>();
let leadOf = new Map<string, string>();
let taskOf = new Map<string, string>();
let rev = 0;
const subs = new Set<() => void>();

/** The host's links (newest first). Workers are kept oldest first under their lead, so a new one lands at the end. */
export function setWorkerLinks(rows: readonly WorkerLink[]): void {
  const leads = new Map<string, string[]>();
  const of = new Map<string, string>();
  const tasks = new Map<string, string>();
  for (const r of [...rows].reverse()) {
    if (!r.sessionId || !r.mainId || r.sessionId === r.mainId || of.has(r.sessionId)) continue;
    of.set(r.sessionId, r.mainId);
    if (r.task) tasks.set(r.sessionId, r.task);
    const list = leads.get(r.mainId);
    if (list) list.push(r.sessionId); else leads.set(r.mainId, [r.sessionId]);
  }
  const same = of.size === leadOf.size && [...of].every(([k, v]) => leadOf.get(k) === v) && tasks.size === taskOf.size && [...tasks].every(([k, v]) => taskOf.get(k) === v);
  if (same) return;
  byLead = leads;
  leadOf = of;
  taskOf = tasks;
  rev += 1;
  for (const fn of subs) fn();
}

export function resetNest(): void { setWorkerLinks([]); }
export function nestRev(): number { return rev; }
export function useNestRev(): number {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => rev);
}
export function leadIdOf(sessionId: string): string | undefined { return leadOf.get(sessionId); }
/** The whole task a worker was given (the chat's own title is cut at 60 characters by the host): the row's hover text. */
export function workerTaskOf(sessionId: string): string | undefined { return taskOf.get(sessionId); }

type Facts = { sessions: Readonly<Record<string, Session | undefined>>; pendingArchive: Readonly<Record<string, unknown>> };
const listed = (x: Session | undefined, f: Facts): x is Session => !!x && !x.archived && !f.pendingArchive[x.id] && x.kind !== 'shell';

/**
 * The lead this chat is listed under, or null when it is listed as a chat of its own. A worker stays a row of its own when the person
 * pinned it or put it in a section, or when its lead is gone or in another project.
 */
export function nestedUnder(x: Session, f: Facts, sectioned: { has(id: string): boolean }): string | null {
  const leadId = leadOf.get(x.id);
  if (!leadId || x.pinned || sectioned.has(x.id) || !listed(x, f)) return null;
  const lead = f.sessions[leadId];
  if (!listed(lead, f) || lead.projectId !== x.projectId) return null;
  // ticket 1587: a master chat has no chat row to hold its workers (it has the Master row), so each worker is listed as a chat of its own.
  if (lead.role === 'master') return null;
  return leadId;
}

/** The workers listed under this lead, oldest first. */
export function workersUnder(leadId: string, f: Facts, sectioned: { has(id: string): boolean }): Session[] {
  const out: Session[] = [];
  for (const id of byLead.get(leadId) ?? []) {
    const x = f.sessions[id];
    if (x && nestedUnder(x, f, sectioned) === leadId) out.push(x);
  }
  return out;
}

/** What a parent row needs to know about one row under it. */
export type ChildStatus = 'needs' | 'working' | 'failed' | 'quiet';
const live = (s: ChildStatus): boolean => s === 'working' || s === 'needs';
/** One worker's state for its lead: "needs" is the one Needs you rule (store/needsYou), so the lead's mark and the worker's own row always agree. */
export function childStatus(x: Session, f: OneChatFacts): ChildStatus {
  if (waitCauseOf(f, x) !== null) return 'needs';
  return x.status === 'working' ? 'working' : x.status === 'error' ? 'failed' : 'quiet';
}

/** Open while any row under it is running or needs the person; closed otherwise. */
export function nestDefaultOpen(children: readonly ChildStatus[]): boolean {
  return children.some(live);
}
/** The person's click wins; without one, the default. */
export function nestOpen(stored: boolean | undefined, children: readonly ChildStatus[]): boolean {
  return stored ?? nestDefaultOpen(children);
}
/** The one mark a folded parent carries for the rows under it: needs you beats failed; nothing otherwise. */
export function nestDot(children: readonly ChildStatus[]): 'needs' | 'failed' | null {
  if (children.includes('needs')) return 'needs';
  if (children.includes('failed')) return 'failed';
  return null;
}

/** Remember the person's click for this parent (kept across restarts with the other sidebar preferences). */
export function setNestFold(parentId: string, open: boolean): void {
  const { nestFolds, update } = usePrefs.getState();
  const next = { ...nestFolds };
  delete next[parentId]; // re-added last, so the newest click is the last key (parseNestFolds keeps the newest)
  next[parentId] = open;
  update({ nestFolds: next });
}
export function useNestFold(parentId: string, children: readonly ChildStatus[]): { open: boolean; set(open: boolean): void } {
  const stored = usePrefs((p) => p.nestFolds[parentId]);
  return { open: nestOpen(stored, children), set: (v) => setNestFold(parentId, v) };
}
