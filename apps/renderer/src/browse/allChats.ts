import { type AgentChoice, ALL_CHATS, type AllChatsFilter } from '#config';
import type { Profile, Project, RecallHit, Session } from '../host/rpc';
import { agentOfSession } from '../ui/CliMark';
import { isTryLane } from '../compare/tryHide';
import { activityAt, isQuickChat, projectLabel, sessionLabel } from '../store/selectors';

/**
 * ticket 1580: the All chats page's model, pure (tested without React). One row per chat: the app's own chats (every project, or one) and, beside them,
 * the chats started outside the app (read from the whole-Mac index). Filters, newest-first order and the one line of "what it did" live here so the page,
 * the keys and the tests agree.
 */
const NONE: ReadonlySet<string> = new Set();

export interface AllChatItem {
  id: string;
  /** Where the chat started: in the app, or directly in an agent's own tool (outside). */
  kind: 'app' | 'outside';
  /** The app's own chat; absent for an outside one. */
  session?: Session;
  project?: Project;
  /** The outside chat as the index holds it. */
  hit?: RecallHit;
  /** A chat with no project (a quick chat's own sandbox). */
  quick: boolean;
  title: string;
  /** The one line of what the chat did (the smart-title summary, else the stored preview); '' when there is none: never invented. */
  summary: string;
  projectName: string;
  /** Newest real activity (else creation). */
  lastAt: number;
  pinned: boolean;
  working: boolean;
  waiting: boolean;
  agent: AgentChoice | null;
}

export function toItem(session: Session, project: Project, waiting: ReadonlySet<string>, profiles: readonly Profile[]): AllChatItem {
  const quick = isQuickChat(project);
  return {
    id: session.id, kind: 'app', session, project, quick,
    title: sessionLabel(session),
    summary: oneLine(session.smart?.summary ?? session.preview ?? '', sessionLabel(session)),
    projectName: quick ? ALL_CHATS.copy.noProject : projectLabel(project),
    lastAt: activityAt(session),
    pinned: session.pinned,
    working: session.status === 'working',
    waiting: waiting.has(session.id),
    agent: agentOfSession(session, profiles),
  };
}

/** The first line of a summary, or '' when it only repeats the title (a line that adds nothing is left out). */
function oneLine(text: string, title: string): string {
  const line = plainPreview(text).split('\n')[0]?.trim() ?? '';
  const same = (a: string, b: string): boolean => a.toLowerCase().replace(/\s+/g, ' ') === b.toLowerCase().replace(/\s+/g, ' ');
  return line === '' || same(line, title) ? '' : line;
}

/** The last part of a folder path, for an outside chat's project column. */
const folderLast = (folder: string): string => folder.split('/').filter(Boolean).at(-1) ?? ALL_CHATS.copy.noProject;

/** One chat from the whole-Mac index. A chat the app also holds is the app's row, never this one (the host marks it `held`). */
export function toOutsideItem(hit: RecallHit): AllChatItem {
  return {
    id: `outside:${hit.id}`, kind: 'outside', hit, quick: false,
    title: hit.title.trim() || ALL_CHATS.copy.noProject,
    // The index holds the matching message, not a summary of the chat: no line is better than a made-up one.
    summary: '',
    projectName: folderLast(hit.folder),
    lastAt: hit.updatedAt,
    pinned: false, working: false, waiting: false,
    agent: hit.cli as AgentChoice,
  };
}

/** Every chat the app lists (not archived, not about to be, not a plain terminal), in a project the window knows; `projectId` limits it to one project. */
export function liveItems(st: { sessions: Readonly<Record<string, Session>>; projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>>; profiles: readonly Profile[] }, waiting: ReadonlySet<string>, projectId: string | null = null, noProject = false): AllChatItem[] {
  const out: AllChatItem[] = [];
  for (const x of Object.values(st.sessions)) {
    if (x.archived || st.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    if (projectId !== null && x.projectId !== projectId) continue;
    const p = st.projects[x.projectId];
    if (!p || p.archived) continue;
    if (noProject && !isQuickChat(p)) continue;
    out.push(toItem(x, p, waiting, st.profiles));
  }
  return out;
}

export interface ChatQuery { filter: AllChatsFilter; query: string }

export const matchesFilter = (c: AllChatItem, f: AllChatsFilter): boolean =>
  f === 'app' ? c.kind === 'app'
    : f === 'outside' ? c.kind === 'outside'
      : f === 'needsYou' ? c.waiting
        : f === 'pinned' ? c.pinned
          : true;

// ticket 1711: the project name is searched too (a project name finds that project's chats, its tab open or closed).
const blob = (c: AllChatItem): string => `${c.title}\n${c.summary}\n${c.projectName}`.toLowerCase();

/** The chats a query shows: every word must match (any order) in the title, the one line of what the chat did or the project name. Newest first. */
export function listChats(items: readonly AllChatItem[], q: ChatQuery): AllChatItem[] {
  const words = q.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((c) => matchesFilter(c, q.filter) && (words.length === 0 || words.every((w) => blob(c).includes(w))))
    .sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id));
}

/**
 * The number on each filter pill: the same search the list applies, so a pill and the list under it never disagree. `outsideTotal` is the index's own
 * count, used for the Outside pill (and All) while the outside chats are still being read page by page; null = use the rows in hand.
 */
export function filterCounts(items: readonly AllChatItem[], search = '', outsideTotal: number | null = null): Record<AllChatsFilter, number> {
  const out = {} as Record<AllChatsFilter, number>;
  for (const f of ALL_CHATS.filters) out[f] = listChats(items, { filter: f, query: search }).length;
  if (outsideTotal !== null && search.trim() === '') {
    const loaded = out.outside;
    const extra = Math.max(0, outsideTotal - loaded);
    out.outside += extra;
    out.all += extra;
  }
  return out;
}

export const EMPTY_WAITING: ReadonlySet<string> = NONE;

/** ticket 1264 (sweep D43): a message as plain text for a line: no heading marks, emphasis, code ticks, fences or link syntax. Pure. */
export function plainPreview(markdown: string): string {
  return markdown
    .replace(/^\s*(```|~~~)[^\n]*$/gm, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
