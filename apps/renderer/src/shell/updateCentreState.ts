import { PRODUCT_NAME, UPDATE_CENTRE } from '#config';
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
  /** Ids the person unticked in the popover (the app is `app`). Everything else is ticked. */
  unticked: string[];
}

export const NO_AGENTS: AgentUpdatesState = { rows: [], running: false, done: 0, total: 0, current: null, checkedAt: null };
const fresh = (): CentreState => ({ phase: 'idle', popover: false, dialog: false, ids: [], withApp: false, agents: NO_AGENTS, agentsLoaded: false, updatedCount: 0, unticked: [] });

let state: CentreState = fresh();
const subs = new Set<() => void>();
export const centreState = (): CentreState => state;
export function setCentre(patch: Partial<CentreState>): void {
  state = { ...state, ...patch };
  for (const fn of subs) fn();
}
export function toggleTick(id: string): void {
  const off = centreState().unticked;
  setCentre({ unticked: off.includes(id) ? off.filter((x) => x !== id) : [...off, id] });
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

// ---------- the popover's rows ----------

export const APP_ROW_ID = 'app';
export type ItemState = 'ready' | 'queued' | 'updating' | 'updated' | 'failed' | 'waiting';
export interface UpdateItem {
  id: string;
  kind: 'app' | 'agent';
  name: string;
  installed: string | undefined;
  available: string | undefined;
  /** The person runs it (the app does not): no tick, a "Run it yourself" link, not counted. */
  manual: boolean;
  /** ticket 1706: a new major version, and a saved copy of the old program that Undo can put back. */
  major?: boolean;
  undoable?: boolean;
  command: string | undefined;
  state: ItemState;
  error: string | undefined;
}

/** "Gemini CLI" is "Gemini" everywhere on screen (the word CLI is never shown). */
export const agentName = (name: string): string => name.replace(/\s+CLI$/, '');

const byName = (a: UpdateItem, b: UpdateItem): number => a.name.localeCompare(b.name);
const known = (v: string | undefined): string | undefined => (v && v.trim() !== '' ? v : undefined);

/** One row per thing with an update: the app first, then the agents A to Z. While a run goes on, the rows of that run stay (also the finished ones). */
export function itemsOf(view: CentreView, s: CentreState, appInstalled: string | undefined): UpdateItem[] {
  const running = s.phase !== 'idle';
  const rows = running ? s.agents.rows.filter((r) => s.ids.includes(r.id)) : [...view.auto, ...view.manual];
  const agents: UpdateItem[] = rows.map((r) => ({
    id: r.id, kind: 'agent' as const, name: agentName(r.name), installed: known(r.installed), available: known(r.available), manual: r.mode === 'manual', major: r.major === true, undoable: r.undoable === true, command: r.command,
    state: r.status === 'updated' ? 'updated' : r.status === 'updating' ? 'updating' : r.status === 'failed' ? 'failed' : r.status === 'blocked' ? 'waiting' : running ? 'queued' : 'ready',
    error: r.error,
  }));
  const showApp = running ? s.withApp : view.app !== null;
  const appState: ItemState = s.phase === 'app-wait' || s.phase === 'restarting' ? 'updating' : s.phase === 'agents' ? 'waiting' : s.phase === 'done' ? 'updated' : 'ready';
  // ticket 1363: a Restart that did not install (Nightly) shows as a failed row with the reason, until it is tried again.
  const appFailed = !running && view.app?.applyError ? view.app.applyError : undefined;
  const app: UpdateItem[] = showApp ? [{ id: APP_ROW_ID, kind: 'app', name: PRODUCT_NAME, installed: known(appInstalled), available: known(view.app?.version), manual: false, command: undefined, state: appFailed ? 'failed' : appState, error: appFailed }] : [];
  return [...app, ...agents.sort(byName)];
}

/** What the button will do: the ticked rows the app can update, and whether the app is one of them. */
export function pickedOf(items: readonly UpdateItem[], unticked: readonly string[]): { ids: string[]; withApp: boolean; count: number; total: number } {
  const can = items.filter((i) => !i.manual);
  const on = can.filter((i) => !unticked.includes(i.id));
  return { ids: on.filter((i) => i.kind === 'agent').map((i) => i.id), withApp: on.some((i) => i.kind === 'app'), count: on.length, total: can.length };
}

/** "Update all", "Update" (one thing), "Update 2" (some ticked). */
export function updateLabel(count: number, total: number): string {
  const P = UPDATE_CENTRE.popover;
  if (count === total) return total === 1 ? P.update : P.updateAll;
  return count === 0 ? P.update : P.updateN(count);
}
