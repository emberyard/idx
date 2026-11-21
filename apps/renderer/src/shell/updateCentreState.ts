import { UPDATE_CENTRE } from '#config';
import { useSyncExternalStore } from 'react';
import type { AgentUpdateRow, AgentUpdatesState } from '../host/rpc';
import type { UpdateStatus } from '../host/preload';

/**
 * ticket 1113: the update centre's shared state. The button, the popover, the dialog and the footer progress line are separate parts of the
 * sidebar; they read ONE small store so they cannot disagree. The orchestration (agents first, the app last and only when no chat is
 * working) lives in `UpdateCentreEngine`; everything here is plain data and pure functions so it is unit-tested without a screen.
 */

export type CentrePhase = 'idle' | 'agents' | 'app-wait' | 'restarting' | 'done';

export interface CentreState {
  phase: CentrePhase;
  popover: boolean;
  dialog: boolean;
  /** The agents the person asked to update in this run, and whether the app restart follows. */
  ids: string[];
  withApp: boolean;
  /** What the host last told us about the agents. */
  agents: AgentUpdatesState;
  agentsLoaded: boolean;
  /** How many agents the finished run updated (for the "N agents updated" line). */
  updatedCount: number;
}

export const NO_AGENTS: AgentUpdatesState = { rows: [], running: false, done: 0, total: 0, current: null, checkedAt: null };
const fresh = (): CentreState => ({ phase: 'idle', popover: false, dialog: false, ids: [], withApp: false, agents: NO_AGENTS, agentsLoaded: false, updatedCount: 0 });

let state: CentreState = fresh();
const subs = new Set<() => void>();
export const centreState = (): CentreState => state;
export function setCentre(patch: Partial<CentreState>): void {
  state = { ...state, ...patch };
  for (const fn of subs) fn();
}
/** Tests start from a clean store. */
export function resetCentre(): void { state = fresh(); for (const fn of subs) fn(); }
const subscribe = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const useCentre = (): CentreState => useSyncExternalStore(subscribe, centreState, centreState);

// ---------- pure parts ----------

export type AppReady = Extract<UpdateStatus, { state: 'ready' }>;
/** The app has a build ready to restart into (a skipped build, or a check in progress that replaces it, does not count). */
export const appReady = (s: UpdateStatus): s is AppReady => s.state === 'ready' && !s.skipped;

export interface CentreView {
  app: AppReady | null;
  /** Agents the app can update itself, and agents it only shows (the person runs the command). */
  auto: AgentUpdateRow[];
  manual: AgentUpdateRow[];
  /** Something to offer: a ready app build or at least one agent it can update. */
  ready: boolean;
}

export function centreView(app: UpdateStatus, agents: AgentUpdatesState): CentreView {
  const rows = agents.rows;
  const auto = rows.filter((r) => r.mode === 'auto' && r.status !== 'updated');
  const manual = rows.filter((r) => r.mode === 'manual');
  const ready = appReady(app) ? app : null;
  return { app: ready, auto, manual, ready: ready !== null || auto.length > 0 };
}

/** The first `max` highlights of an update and how many more there are. */
export function highlightsOf(notes: readonly string[] | undefined, max = 5): { shown: string[]; more: number } {
  const all = (notes ?? []).map((n) => n.trim()).filter(Boolean);
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** "17h ago", "3 days ago"; undefined when the time is not known. */
export function ageText(at: number | undefined, now: number): string | undefined {
  if (at === undefined || !Number.isFinite(at) || at > now) return undefined;
  const A = UPDATE_CENTRE.age;
  const m = Math.floor((now - at) / A.minuteMs);
  if (m < 1) return 'just now';
  if (m < A.minutesPerHour) return `${m} min ago`;
  const h = Math.floor(m / A.minutesPerHour);
  if (h < A.hoursAsDaysFrom) return `${h}h ago`;
  return `${Math.floor(h / A.hoursPerDay)} days ago`;
}

/** The progress line the footer shows now, or null when nothing is going on. */
export type Progress =
  | { kind: 'agents'; name: string; done: number; total: number }
  | { kind: 'waiting' }
  | { kind: 'restarting' }
  | { kind: 'done'; count: number }
  | { kind: 'failed'; row: AgentUpdateRow }
  | { kind: 'downloading'; version: string; percent: number | undefined };

export function progressOf(s: CentreState, app: UpdateStatus): Progress | null {
  if (s.phase === 'agents' && s.agents.running) {
    const name = s.agents.current ?? s.agents.rows.find((r) => s.ids.includes(r.id) && r.status !== 'updated')?.name ?? '';
    return { kind: 'agents', name, done: s.agents.done, total: s.agents.total };
  }
  if (s.phase === 'app-wait') return { kind: 'waiting' };
  if (s.phase === 'restarting') return { kind: 'restarting' };
  if (s.phase === 'done') return { kind: 'done', count: s.updatedCount };
  const failed = s.agents.rows.find((r) => r.status === 'failed' || r.status === 'blocked');
  if (failed && !s.agents.running) return { kind: 'failed', row: failed };
  if (app.state === 'downloading') return { kind: 'downloading', version: app.version, percent: app.percent };
  if (app.state === 'available') return { kind: 'downloading', version: app.version, percent: undefined };
  return null;
}
