import { type AgentChoice, ALL_CHATS, type AllChatsFilter, OUTSIDE_CHATS, SEARCH } from '#config';
import { type ArchiveEntry, reasonText } from '../archive/entries';
import type { Profile, Project, RecallHit, Session, SessionSearchHit } from '../host/rpc';
import { shortDate } from '../recall/pastChat';
import { agentOfSession } from '../ui/CliMark';
import { isTryLane } from '../compare/tryHide';
import { activityAt, isQuickChat, isRunning, projectLabel, sessionLabel } from '../store/selectors';
import type { IdxState } from '../store/store';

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
  /** ticket 1946: set on an archived chat: what Restore brings back. */
  archived?: ArchiveEntry;
  /** ticket 1946: why and when it was archived, shown on its row. Not searched. */
  note?: string;
  /** ticket 1941: the message that has the searched words; only while searching. */
  match?: { text: string; marks: ReadonlyArray<readonly [number, number]>; hit: SessionSearchHit };
}

/** A search hit's line and its marks, a close match labelled. One form for ⌘K and All chats. */
export function hitLine(h: SessionSearchHit): { text: string; marks: ReadonlyArray<readonly [number, number]> } {
  const marks: ReadonlyArray<readonly [number, number]> = h.matches.length > 0 ? h.matches : [[h.matchStart, h.matchLength]];
  if (!h.close) return { text: h.snippet, marks };
  const lead = `${SEARCH.copy.closeMatch}: `;
  return { text: `${lead}${h.snippet}`, marks: marks.map(([at, n]) => [at + lead.length, n] as const) };
}

/** The one smart-title summary row of a chat in the search index: it is no message, so there is no place in the chat to jump to. */
export const isSummaryHit = (h: Pick<SessionSearchHit, 'messageId'>): boolean => h.messageId.startsWith('smart:');

/** Every word typed is in the chat's name: the person is opening the chat, not looking for a line in it. It opens where they left it. */
export function titleHas(query: string, title: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const t = title.toLowerCase();
  return words.length > 0 && words.every((w) => t.includes(w));
}

/** A row is one line, so the text before the first marked word is shortened until the word shows. Pure. */
function fromMatch(line: { text: string; marks: ReadonlyArray<readonly [number, number]> }): { text: string; marks: ReadonlyArray<readonly [number, number]> } {
  const cut = (line.marks[0]?.[0] ?? 0) - ALL_CHATS.matchLeadChars;
  if (cut <= 0) return line;
  return { text: `\u2026${line.text.slice(cut)}`, marks: line.marks.map(([at, n]) => [at - cut + 1, n] as const) };
}

/**
 * ticket 1941: the message search of ⌘K laid over the page's rows: a chat that has a hit carries its best line. With `outsideToo`, a chat started
 * elsewhere that is not among the rows yet (older than the pages read) gets a row of its own. Memory notes and files are not chats. Pure.
 */
export function withMatches(items: readonly AllChatItem[], hits: readonly SessionSearchHit[], projects: Readonly<Record<string, Project>>, outsideToo: boolean): AllChatItem[] {
  const found = new Map<string, SessionSearchHit>();
  for (const h of hits) {
    if (h.memoryId || h.outputId || h.source === 'memory' || h.source === 'output') continue;
    const id = h.outside ? `outside:${h.outside.nativeId}` : h.past ? `outside:${h.past.id}` : h.sessionId;
    const had = found.get(id);
    // A line that was really said beats the summary row: it is the one a jump can reach.
    if (!had || (isSummaryHit(had) && !isSummaryHit(h))) found.set(id, h);
  }
  const out = items.map((c) => {
    // A chat with no project archived as a whole is one row for all its chats.
    const key = c.archived?.kind === 'project' ? [...found].find(([, x]) => x.projectId === c.archived?.projectId)?.[0] : c.id;
    const h = key === undefined ? undefined : found.get(key);
    if (!h) return c;
    found.delete(key!);
    return { ...c, match: { ...fromMatch(hitLine(h)), hit: h } };
  });
  if (!outsideToo) return out;
  for (const [id, h] of found) {
    if (!h.past && !h.outside) continue;
    const project = projects[h.projectId];
    out.push({
      id, kind: 'outside', quick: false,
      title: (h.outside?.title || h.title || '').trim() || OUTSIDE_CHATS.copy.untitled,
      summary: '', projectName: h.past?.folder ? folderLast(h.past.folder) : project ? projectLabel(project) : '',
      // ticket 1946: when the chat was last used, not when the matching line was said.
      lastAt: h.past?.usedAt ?? h.ts, pinned: false, working: false, waiting: false,
      agent: (h.outside?.cli ?? h.cli) as AgentChoice,
      match: { ...fromMatch(hitLine(h)), hit: h },
    });
  }
  return out;
}

export function toItem(session: Session, project: Project, waiting: ReadonlySet<string>, profiles: readonly Profile[], chatAgents?: IdxState['chatAgents']): AllChatItem {
  const quick = isQuickChat(project);
  return {
    id: session.id, kind: 'app', session, project, quick,
    title: sessionLabel(session),
    summary: oneLine(session.smart?.summary ?? session.preview ?? '', sessionLabel(session)),
    projectName: quick ? ALL_CHATS.copy.noProject : projectLabel(project),
    lastAt: activityAt(session),
    pinned: session.pinned,
    working: isRunning(chatAgents ? { chatAgents } : {}, session),
    waiting: waiting.has(session.id),
    agent: agentOfSession(session, profiles),
  };
}

/** ticket 1946: an archived chat (or a chat with no project archived as a whole) as a row of the list. */
export function toArchivedItem(e: ArchiveEntry, profiles: readonly Profile[], idleDays: number): AllChatItem {
  const quick = e.kind === 'project' || (e.project ? isQuickChat(e.project) : false);
  return {
    id: e.session ? e.id : e.key, kind: 'app', ...(e.session ? { session: e.session } : {}), quick, archived: e,
    title: e.title,
    summary: e.session ? oneLine(e.session.smart?.summary ?? e.session.preview ?? '', e.title) : '',
    note: ALL_CHATS.copy.archivedNote(reasonText(e, idleDays), shortDate(e.archivedAt ?? e.lastAt)),
    projectName: quick ? ALL_CHATS.copy.noProject : e.where,
    lastAt: e.lastAt,
    pinned: false, working: false, waiting: false,
    agent: e.session ? agentOfSession(e.session, profiles) : null,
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
export function liveItems(st: { sessions: Readonly<Record<string, Session>>; projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>>; profiles: readonly Profile[]; chatAgents?: IdxState['chatAgents'] }, waiting: ReadonlySet<string>, projectId: string | null = null, noProject = false): AllChatItem[] {
  const out: AllChatItem[] = [];
  for (const x of Object.values(st.sessions)) {
    if (x.archived || st.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    if (projectId !== null && x.projectId !== projectId) continue;
    const p = st.projects[x.projectId];
    if (!p || p.archived) continue;
    if (noProject && !isQuickChat(p)) continue;
    out.push(toItem(x, p, waiting, st.profiles, st.chatAgents));
  }
  return out;
}

export interface ChatQuery { filter: AllChatsFilter; query: string }

export const matchesFilter = (c: AllChatItem, f: AllChatsFilter): boolean =>
  f === 'outside' ? c.kind === 'outside'
    : f === 'pinned' ? c.pinned
      : f === 'archived' ? c.archived !== undefined
        : true;

// ticket 1711: the project name is searched too (a project name finds that project's chats, its tab open or closed).
const blob = (c: AllChatItem): string => `${c.title}\n${c.summary}\n${c.projectName}`.toLowerCase();

/** When an archived chat was archived (items from before that was kept: when it was last used); 0 for the others. */
const archivedAt = (c: AllChatItem): number => (c.archived ? c.archived.archivedAt ?? c.archived.lastAt : 0);

/**
 * The chats a query shows: those with a message hit (`withMatches`), and those where every word (any order) is in the title, the one line of what
 * the chat did or the project name. Newest first, the archived chats after all the others, the newest archived of them first.
 */
export function listChats(items: readonly AllChatItem[], q: ChatQuery): AllChatItem[] {
  const words = q.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((c) => matchesFilter(c, q.filter) && (words.length === 0 || c.match !== undefined || words.every((w) => blob(c).includes(w))))
    .sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || archivedAt(b) - archivedAt(a) || b.lastAt - a.lastAt || a.id.localeCompare(b.id));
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
