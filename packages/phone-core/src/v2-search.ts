import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Project, Session } from '@idx/protocol/schemas';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { needsYou, type CoreState } from './state.ts';

/** IDX-746 P5: Projects and Search logic, pure. */

export type SearchChatState = 'needs' | 'running' | 'done' | 'stopped';

/** One state per chat for the filter: needs you (an urgent item), running, stopped (ended with an error), else done. */
export function chatState(x: Session, waiting: ReadonlySet<string>): SearchChatState {
  if (waiting.has(x.id) || x.status === 'needs_you') return 'needs';
  if (x.status === 'working') return 'running';
  if (x.status === 'error') return 'stopped';
  return 'done';
}

const waitingIds = (s: Pick<CoreState, 'attention' | 'sessions' | 'projects'>): Set<string> => new Set(needsYou(s).map((r) => r.session.id));
const live = (x: Session): boolean => !x.archived && x.kind !== 'shell';

export interface ProjectRow { project: Project; needs: number; running: number; chats: number; lastAt: number }

/** The Projects tab: pinned first (by the Mac's pin order), then the rest by last activity; archived projects and empty quick-chat folders are left out. */
export function projectRows(s: Pick<CoreState, 'projects' | 'sessions' | 'attention'>): { pinned: ProjectRow[]; rest: ProjectRow[] } {
  const waiting = waitingIds(s);
  const rows: ProjectRow[] = s.projects.filter((p) => !p.archived && !p.quick).map((project) => {
    const chats = Object.values(s.sessions).filter((x) => x.projectId === project.id && live(x));
    return {
      project, chats: chats.length,
      needs: chats.filter((x) => waiting.has(x.id)).length,
      running: chats.filter((x) => x.status === 'working' && !waiting.has(x.id)).length,
      lastAt: Math.max(project.lastOpenedAt, ...chats.map((x) => x.lastEventAt)),
    };
  });
  const pinned = rows.filter((r) => r.project.pinned).sort((a, b) => (a.project.pinRank ?? Infinity) - (b.project.pinRank ?? Infinity) || b.lastAt - a.lastAt);
  const rest = rows.filter((r) => !r.project.pinned).sort((a, b) => b.lastAt - a.lastAt);
  return { pinned, rest };
}

export const matches = (text: string | undefined, q: string): boolean => !!text && text.toLowerCase().includes(q.trim().toLowerCase());

export interface SearchFilters { cli?: string | undefined; projectId?: string | undefined; state?: SearchChatState | undefined; days?: number | undefined }
export const noFilters = (f: SearchFilters): boolean => !f.cli && !f.projectId && !f.state && !f.days;

const dayMs = 86_400_000;
const inDays = (at: number, f: SearchFilters, now: number): boolean => !f.days || now - at <= f.days * dayMs;

/** Chats whose title matches, and projects whose name matches, from the lists the phone holds, narrowed by the filters. */
export function searchLocal(q: string, s: Pick<CoreState, 'projects' | 'sessions' | 'attention'>, f: SearchFilters, now: number): { chats: Session[]; projects: ProjectRow[] } {
  if (!q.trim()) return { chats: [], projects: [] };
  const waiting = waitingIds(s);
  const chats = Object.values(s.sessions).filter(live)
    .filter((x) => (matches(x.title, q) || matches(x.kind, q) || matches(x.model, q) || matches(x.preview, q)) && (!f.cli || x.kind === f.cli) && (!f.projectId || x.projectId === f.projectId)
      && (!f.state || chatState(x, waiting) === f.state) && inDays(x.lastEventAt, f, now))
    .sort((a, b) => b.lastEventAt - a.lastEventAt);
  // A project has no CLI, state or date of its own: a CLI or state filter hides projects (they would not narrow anything), a project filter keeps that one.
  const { pinned, rest } = projectRows(s);
  const projects = f.cli || f.state ? [] : [...pinned, ...rest].filter((r) => matches(r.project.name, q) && (!f.projectId || r.project.id === f.projectId) && inDays(r.lastAt, f, now));
  return { chats, projects };
}

/** Message hits narrowed by the filters. A hit in a chat started elsewhere (not an IDX chat) cannot be opened on a phone and is dropped. */
export function filterHits(hits: readonly SessionSearchHit[], s: Pick<CoreState, 'sessions' | 'attention' | 'projects'>, f: SearchFilters, now: number): SessionSearchHit[] {
  const waiting = waitingIds(s);
  return hits.filter((h) => {
    if (h.outside) return false;
    const x = s.sessions[h.sessionId];
    if (!x || x.archived) return false;
    return (!f.cli || h.cli === f.cli) && (!f.projectId || h.projectId === f.projectId) && (!f.state || chatState(x, waiting) === f.state) && inDays(h.ts, f, now);
  });
}

/** A snippet split around its first match for bold drawing: [before, match, after]. */
export function splitSnippet(h: Pick<SessionSearchHit, 'snippet' | 'matchStart' | 'matchLength'>): [string, string, string] {
  const a = Math.min(h.matchStart, h.snippet.length);
  const b = Math.min(a + h.matchLength, h.snippet.length);
  return [h.snippet.slice(0, a), h.snippet.slice(a, b), h.snippet.slice(b)];
}

export const SEARCH_MIN_CHARS = 2;
export const dateDays = (id: string): number | undefined => PHONE_V2.search.dates.find((d) => d.id === id)?.days;
