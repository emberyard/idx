import { DEFAULT_SESSION_TITLE, QUIT_GUARD, UPDATE_RESTART_SHEET } from '#config';
import { useSyncExternalStore } from 'react';
import { dueSchedules, scheduleTitle } from '@idx/protocol/config-schedules';
import { keepsRunningLabels, restartCuts } from '@idx/protocol/run-watch';
import type { HostClient } from '../host/rpc';

/**
 * ticket 1558: the sheet "Restart to Update" opens. One small store, so the pill, the sidebar buttons, the progress line and the update centre
 * all ask the same way, and the sheet (mounted once per window) answers. Plain data and functions; the screen is `RestartSheet.tsx`.
 */

/** `cut` (ticket 1644): an idle chat whose helpers or background jobs are still running; a restart cuts them. */
export interface ActiveChat { id: string; title: string; waiting: boolean; cut?: { helpers: number; jobs: number }; scheduled?: boolean; /** ticket 1926: the host's word for a working chat. */ after?: 'carries' | 'tab' | 'stops'; /** ticket 1926: a terminal or `!` command, not a chat. */ command?: boolean; /** ticket 1958: a schedule made in the app that is due soon, not a chat. */ due?: boolean }
export type SheetStage = 'closed' | 'checking' | 'chats' | 'unknown' | 'installing';

export interface SheetState {
  stage: SheetStage;
  chats: ActiveChat[];
  /** ticket 1597: background jobs the restart will stop (the CLI's own tracked ones; 0 = none, or none the app knows about). */
  jobsStop: number;
  /** ticket 1604: detached jobs and agents the restart will NOT stop (one label each). */
  keeps: string[];
  /** The control that was pressed; the sheet hangs under it. */
  anchor: HTMLElement | null;
  /** ticket 1911: asked from the sidebar's update card: the card itself becomes the question, nothing opens over it. */
  inCard: boolean;
  /** Counts each ask, so a late answer to an earlier ask is thrown away. */
  run: number;
}

const fresh = (): SheetState => ({ stage: 'closed', chats: [], jobsStop: 0, keeps: [], anchor: null, inCard: false, run: 0 });
let state: SheetState = fresh();
const subs = new Set<() => void>();
export const sheetState = (): SheetState => state;
function set(patch: Partial<SheetState>): void {
  state = { ...state, ...patch };
  for (const fn of subs) fn();
}
const subscribe = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const useRestartSheet = (): SheetState => useSyncExternalStore(subscribe, sheetState, sheetState);
/** Tests start clean. */
export function resetRestartSheet(): void { state = fresh(); for (const fn of subs) fn(); }

/** Where the sheet hangs when nothing was pressed (the menu opens it): a control that stays, never the progress line, which goes away. */
const ANCHOR_IDS = ['update-centre-button', 'update-pill'];

/** The click: the sheet is on screen in this call, showing "Checking chats…"; the sheet's effect asks the host. */
export function requestRestart(anchor?: HTMLElement | null): void {
  const el = anchor ?? ANCHOR_IDS.map((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)).find((e) => e !== null) ?? document.body;
  set({ stage: 'checking', chats: [], anchor: el, inCard: el.closest('[data-update-card]') !== null, run: state.run + 1 });
}
export const closeSheet = (): void => set({ stage: 'closed', chats: [] });
export const retryCheck = (): void => set({ stage: 'checking', chats: [], run: state.run + 1 });
export const showChats = (chats: ActiveChat[], extra: { jobsStop?: number; keeps?: string[] } = {}): void => set({ stage: 'chats', chats, jobsStop: extra.jobsStop ?? 0, keeps: extra.keeps ?? [] });
export const showUnknown = (): void => set({ stage: 'unknown', chats: [] });
export const setInstalling = (): void => set({ stage: 'installing' });

/** Host session rows to the chats a restart would cut off: working, or waiting for the person. Archived chats never count. ticket 1644: plus idle chats with live helpers or jobs (`cuts`). */
export function activeChats(rows: readonly { id: string; title?: string; status?: string; archived?: boolean }[], cuts: ReturnType<typeof restartCuts> = []): ActiveChat[] {
  const kinds: Record<string, boolean> = { working: false, needs_you: true };
  const titleOf = (r: { title?: string }): string => (r.title && r.title.length > 0 ? r.title : DEFAULT_SESSION_TITLE);
  const out: ActiveChat[] = rows.flatMap((r) => {
    const status = r.status ?? '';
    if (r.archived === true || !Object.hasOwn(kinds, status)) return [];
    return [{ id: r.id, title: titleOf(r), waiting: kinds[status] === true }];
  });
  const listed = new Set(out.map((c) => c.id));
  for (const c of cuts) {
    if (c.sessionId !== null && listed.has(c.sessionId)) continue;
    const row = c.sessionId === null ? undefined : rows.find((r) => r.id === c.sessionId);
    if (row?.archived === true) continue;
    out.push({ id: c.sessionId ?? `cut:${out.length}`, title: row ? titleOf(row) : c.chatName ?? DEFAULT_SESSION_TITLE, waiting: false, cut: { helpers: c.helpers, jobs: c.jobs } });
  }
  return out;
}

/**
 * Asks the host who is working or waiting, and who has helpers or background jobs running. `null` = no answer in time or a failure of either
 * ask: never read as "nobody". A Run watch switched Off adds nothing.
 * ticket 1926: `restart.preview` says which working chats carry on and which terminal commands end. An older host has no answer: nothing is promised.
 * ticket 1958: with `scheduled`, each of the app's own schedules that is due soon is one row too.
 */
export async function checkChats(client: Pick<HostClient, 'call'>, timeoutMs: number = QUIT_GUARD.checkTimeoutMs, opts: { scheduled?: boolean } = {}): Promise<ActiveChat[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  try {
    // ticket 1885: the sheet also names chats that only hold a scheduled job ("Update when they finish" does not wait for them: a repeating job never finishes).
    const both = Promise.all([client.call('session.list', {}), client.call('running.list', {}), opts.scheduled === true ? client.call('schedule.list', {}).catch(() => null) : null,
      client.call('restart.preview', {}).catch(() => null), opts.scheduled === true ? client.call('schedules.list', {}).catch(() => null) : null]).catch(() => null);
    const got = await Promise.race([both, timeout]);
    if (got === null) return null;
    const [rows, run, schedule, preview, own] = got;
    if (!Array.isArray(rows) || !run || !Array.isArray(run.items)) return null;
    const after = new Map((preview?.chats ?? []).map((c) => [c.sessionId, c.after]));
    const chats: ActiveChat[] = activeChats(rows, run.enabled === false ? [] : restartCuts(run.items)).map((c) => { const a = after.get(c.id); return a === undefined ? c : { ...c, after: a }; });
    for (const c of preview?.commands ?? []) chats.push({ id: c.id, title: c.command, waiting: false, command: true });
    for (const i of dueSchedules(own?.items ?? [], Date.now())) chats.push({ id: `schedule:${i.id}`, title: scheduleTitle(i.prompt), waiting: false, due: true });
    // An older host without the list: the chats it could name still stand.
    if (!schedule || !Array.isArray(schedule.items)) return chats;
    const listed = new Set(chats.map((c) => c.id));
    for (const { sessionId } of schedule.items) {
      if (listed.has(sessionId)) continue;
      listed.add(sessionId);
      const title = rows.find((r) => r.id === sessionId)?.title;
      chats.push({ id: sessionId, title: title && title.length > 0 ? title : DEFAULT_SESSION_TITLE, waiting: false, scheduled: true });
    }
    return chats;
  } finally { clearTimeout(timer); }
}

export const stateWord = (c: ActiveChat): string => (c.command ? UPDATE_RESTART_SHEET.stateCommand : c.due ? UPDATE_RESTART_SHEET.stateDue : c.scheduled ? UPDATE_RESTART_SHEET.stateScheduled
  : c.cut ? UPDATE_RESTART_SHEET.stateHelpers(c.cut.helpers, c.cut.jobs) : c.waiting ? UPDATE_RESTART_SHEET.stateWaiting : UPDATE_RESTART_SHEET.stateWorking(c.after ?? 'stops'));

/** ticket 1604: the detached jobs and agents a restart will not stop, from the host's one running list. A host that cannot say gives none. */
export async function keepsRunning(client: Pick<HostClient, 'call'>): Promise<string[]> {
  try { const l = await client.call('running.list', {}); return l && Array.isArray(l.items) ? keepsRunningLabels(l.items) : []; } catch { return []; }
}
