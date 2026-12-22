import { useEffect } from 'react';
import { create } from 'zustand';
import { RECALL } from '#config';
import type { HostClient, Project, RecallCounts, RecallHit, Session } from '../host/rpc';
import { useClientOr, useIdx } from '../store/context';
import { isQuickChat } from '../store/selectors';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1580: chats started outside the app (directly in an agent's own tool), read from the host's whole-Mac past-chat index (`recall.*`, read-only).
 * One store per window holds the per-folder counts (one grouped read of the index, asked at most every `RECALL.counts.windowMinMs`) so the sidebar line
 * "All chats · N" and the All chats page agree. Unknown stays unknown: a count is never 0 for a list that is off or still being built.
 */
export interface OutsideIndex {
  /** null until the host has answered; false = the index is off (the page then says how to turn it on). */
  on: boolean | null;
  ready: boolean;
  /** Chats per folder path (the index's own grouped count; agent runs left out). Empty until known. */
  byFolder: ReadonlyMap<string, number>;
  total: number;
  askedAt: number;
}

const EMPTY: OutsideIndex = { on: null, ready: false, byFolder: new Map(), total: 0, askedAt: 0 };
export const useOutsideIndex = create<OutsideIndex>(() => EMPTY);

let inflight: Promise<void> | null = null;
export function loadOutsideIndex(client: Pick<HostClient, 'call'>, now = Date.now()): Promise<void> {
  const cur = useOutsideIndex.getState();
  if (cur.askedAt && now - cur.askedAt < RECALL.counts.windowMinMs) return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const status = await client.call('recall.status', {});
      if (!status.enabled) { useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: now }); return; }
      const counts: RecallCounts = await client.call('recall.counts', {});
      const byFolder = new Map(counts.folders.map((f) => [f.folder, f.chats]));
      useOutsideIndex.setState({ on: true, ready: counts.known, byFolder, total: counts.folders.reduce((n, f) => n + f.chats, 0), askedAt: now });
    } catch {
      useOutsideIndex.setState({ ...useOutsideIndex.getState(), askedAt: now });
    } finally { inflight = null; }
  })();
  return inflight;
}

/** Asks the host for the counts when a surface that shows them is on screen. */
export function useOutsideIndexLoaded(): OutsideIndex {
  const client = useClientOr();
  useEffect(() => { if (client) void loadOutsideIndex(client); }, [client]);
  useCatchUp('outside-index', async () => {
    if (!client) return;
    useOutsideIndex.setState({ askedAt: 0 });
    await loadOutsideIndex(client);
  });
  return useOutsideIndex();
}

/** The in-app chats the index also holds (a chat the app ran has its transcript in the agent's own store): they are not "outside". */
const heldCount = (sessions: readonly Pick<Session, 'providerSessionId'>[]): number => sessions.filter((s) => s.providerSessionId !== undefined).length;

/**
 * How many chats outside the app belong to a scope. A project: the index's count for its folder, less its own chats the index also holds.
 * Everything (`path` null): every folder, less every in-app chat the index also holds. null = not known (never 0).
 */
export function outsideCount(index: OutsideIndex, path: string | null, inApp: readonly Pick<Session, 'providerSessionId'>[]): number | null {
  if (!index.on || !index.ready) return null;
  const folder = path === null ? index.total : index.byFolder.get(path) ?? 0;
  return Math.max(0, folder - heldCount(inApp));
}

/**
 * ticket 1676: the chats a count line may include, grouped by project, built once per (sessions, projects, pendingArchive) triple. Before, every project's
 * "All chats" line filtered every chat of the app on every store change (60 x 3,000 per change, 1.4 s of a 14.7 s profile).
 */
interface LiveChats { sessions: object; projects: object; pending: object; byProject: Map<string, Session[]>; all: Session[]; quick: Session[] }
let liveCache: LiveChats | null = null;
function liveChats(sessions: Readonly<Record<string, Session>>, projects: Readonly<Record<string, Project | undefined>>, pending: Readonly<Record<string, unknown>>): LiveChats {
  const c = liveCache;
  if (c && c.sessions === sessions && c.projects === projects && c.pending === pending) return c;
  const byProject = new Map<string, Session[]>(); const all: Session[] = []; const quick: Session[] = [];
  for (const x of Object.values(sessions)) {
    const p = projects[x.projectId];
    if (x.archived || pending[x.id] || x.kind === 'shell' || !p || p.archived) continue;
    all.push(x);
    if (isQuickChat(p)) quick.push(x);
    const g = byProject.get(x.projectId);
    if (g) g.push(x); else byProject.set(x.projectId, [x]);
  }
  liveCache = { sessions, projects, pending, byProject, all, quick };
  return liveCache;
}
const NONE: Session[] = [];

/** The number on a sidebar "All chats · N" line: the in-app chats plus the outside ones when they are known. */
export function useAllChatsCount(projectId: string | null, noProject = false): number {
  const index = useOutsideIndexLoaded();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pending = useIdx((s) => s.pendingArchive);
  const idx = liveChats(sessions, projects, pending);
  const live = projectId === null ? (noProject ? idx.quick : idx.all) : (idx.byProject.get(projectId) ?? NONE).filter((x) => !noProject || isQuickChat(projects[x.projectId]!));
  const path = projectId === null ? null : projects[projectId]?.path ?? null;
  const outside = noProject ? null : projectId !== null && (path === null || isQuickChat(projects[projectId]!)) ? null : outsideCount(index, path, live);
  return live.length + (outside ?? 0);
}

/** One chat from the whole-Mac index as the page lists it. Held chats (also a chat of the app) are the app's own row, never this one. */
export type OutsideHit = RecallHit;
