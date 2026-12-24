import { useContext, useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Project, Session } from '../host/rpc';
import type { IdxState } from '../store/store';
import { useRunList } from '../runwatch/useRunList';
import { stoppingJobs } from '../shell/restartFacts';
import { useIdx } from '../store/context';
import { IDLE_RULE, busyChats, idleMsOf, isIdleChat, isLiveChat, isQuietProject, type IdleFacts, quietMsOf, useIdleRuns } from '../store/idleHide';
import { waitingChats } from '../store/needsYou';
import { projectChats } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { draftMemory } from '../store/restoreMemory';
import { frontSessionIds } from './settled';
import { keptIn } from './listKeep';
import { SidebarHold } from './stableOrder';

/**
 * ticket 1571: the one place the sidebar learns which chats have a live helper or background job. The host's running list (one read, kept fresh by its own
 * events) plus the window's own tracked background shells. Mounted once by the Sidebar; until it has an answer nothing is judged idle.
 */
export function IdleRunsFeeder(): null {
  const { list } = useRunList();
  const own = useIdx(useShallow((st) => Object.keys(st.live).filter((id) => st.live[id] === true && st.messages[id] !== undefined && stoppingJobs(st.messages[id]!) > 0)));
  useEffect(() => {
    const next = busyChats(list, own);
    const cur = useIdleRuns.getState().busy;
    const same = next === cur || (next !== null && cur !== null && next.size === cur.size && [...next].every((id) => cur.has(id)));
    if (!same) useIdleRuns.setState({ busy: next });
  }, [list, own]);
  return null;
}

type IdleSlices = Pick<IdxState, 'sessions' | 'attention' | 'permissions' | 'pendingArchive' | 'activeSessionByProject' | 'columns' | 'composerDrafts'>;
/** The facts the rule reads, from the store's slices and the two settings (a hook and the keyboard walk build them the same way). */
export function buildIdleFacts(st: IdleSlices, o: { now: number; hours: number | null; days: number | null; busy: ReadonlySet<string> | null }): IdleFacts {
  const draftCache = new Map<string, boolean>();
  return {
    now: o.now, idleMs: idleMsOf(o.hours), quietMs: quietMsOf(o.days), busy: o.busy,
    front: frontSessionIds(st),
    waiting: new Set(waitingChats(st).map((w) => w.sessionId)),
    unread: new Set(st.attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId)),
    kept: keptIn,
    draft: (id) => {
      const hit = draftCache.get(id);
      if (hit !== undefined) return hit;
      const text = st.composerDrafts[id];
      // An old draft is still there when the chat opens; it just no longer keeps the chat or its project listed.
      const has = draftMemory.recent(id) ?? (typeof text === 'string' && text.trim() !== '');
      draftCache.set(id, has);
      return has;
    },
  };
}

/** The idle check for code outside React (the Previous / Next chat walk): the same rule, no hold. */
export function idleCheckNow(st: IdxState, projectId: string, now: number): { idle: (x: Session) => boolean; live: (x: Session) => boolean } {
  const p = usePrefs.getState();
  const facts = buildIdleFacts(st, { now, hours: p.chatIdleHideHours, days: p.projectQuietDays, busy: useIdleRuns.getState().busy });
  return { idle: (x) => isIdleChat(x, facts, projectId), live: (x) => IDLE_RULE.on && isLiveChat(x, facts, projectId) };
}

export interface IdleSystem {
  /** True = leave this chat out of its list (idle). `list` = the list it is shown in (a project id, or 'quick'). */
  isIdle(x: Session, list?: string): boolean;
  /** True = something is happening in or around this chat: list it even past the cap. */
  isLive(x: Session, list?: string): boolean;
  /** The ids of the projects (of `projects`) that fold into Quiet projects. */
  quiet(projects: readonly Project[]): ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The idle and quiet judgement for this render. `now` is the sidebar's age tick. While the pointer or keyboard focus is in the sidebar a chat or project that is
 * newly idle stays where it is (nothing leaves under the pointer); it goes when the sidebar is released. Activity brings one back at once.
 */
export function useIdleSystem(now: number): IdleSystem {
  const hours = usePrefs((p) => p.chatIdleHideHours);
  const days = usePrefs((p) => p.projectQuietDays);
  const busy = useIdleRuns((s) => s.busy);
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const activeSessionByProject = useIdx((s) => s.activeSessionByProject);
  const columns = useIdx((s) => s.columns);
  const drafts = useIdx((s) => s.composerDrafts);
  const activeProjectId = useIdx((s) => s.activeProjectId);
  const holding = useContext(SidebarHold);
  const hiddenChats = useRef(new Set<string>());
  const hiddenProjects = useRef(new Set<string>());
  return useMemo(() => {
    const facts = buildIdleFacts({ sessions, attention, permissions, pendingArchive, activeSessionByProject, columns, composerDrafts: drafts }, { now, hours, days, busy });
    // Held: a row that is newly idle waits for the sidebar to be released; one that was already out stays out; one with activity comes back at once.
    const verdict = (raw: boolean, id: string, seen: Set<string>): boolean => {
      if (!raw) { seen.delete(id); return false; }
      if (holding && !seen.has(id)) return false;
      seen.add(id);
      return true;
    };
    return {
      isIdle: (x, list) => verdict(isIdleChat(x, facts, list), x.id, hiddenChats.current),
      isLive: (x, list) => IDLE_RULE.on && isLiveChat(x, facts, list),
      quiet: (projects) => {
        if (busy === null) return NONE;
        const out = new Set<string>();
        for (const p of projects) {
          const chats = projectChats({ sessions, pendingArchive }, p.id);
          if (verdict(isQuietProject(p, chats, facts, activeProjectId), p.id, hiddenProjects.current)) out.add(p.id);
        }
        return out;
      },
    };
  }, [now, hours, days, busy, sessions, attention, permissions, pendingArchive, activeSessionByProject, columns, drafts, activeProjectId, holding]);
}
