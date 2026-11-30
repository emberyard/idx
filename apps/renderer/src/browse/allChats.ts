import { type AgentChoice, ALL_CHATS, type AllChatsFilter, type AllChatsSort } from '#config';
import type { Profile, Project, Session } from '../host/rpc';
import { agentOfSession } from '../ui/CliMark';
import { isTryLane } from '../compare/tryHide';
import { activityAt, isQuickChat, projectLabel, sessionLabel } from '../store/selectors';

/**
 * ticket 1264: the All chats page's model, pure (tested without React). One item per chat in every project; filters, sort and the
 * multi-select rules live here so the page, the keys and the tests agree.
 */

/** The project filter: a project id, `NO_PROJECT` (the chats with no project), or null (every project). */
export const NO_PROJECT = '__none__';
const NONE: ReadonlySet<string> = new Set();

export interface AllChatItem {
  id: string;
  session: Session;
  project: Project;
  /** A chat with no project (a quick chat's own sandbox). */
  quick: boolean;
  title: string;
  projectName: string;
  /** Newest real activity (else creation). */
  lastAt: number;
  pinned: boolean;
  archived: boolean;
  working: boolean;
  waiting: boolean;
  /** ticket 1264: finished and quiet (sidebar/settled.ts): in the sidebar's Settled group. */
  settled: boolean;
  agent: AgentChoice | null;
}

export function toItem(session: Session, project: Project, waiting: ReadonlySet<string>, profiles: readonly Profile[], settled: ReadonlySet<string> = NONE): AllChatItem {
  const quick = isQuickChat(project);
  return {
    id: session.id, session, project, quick,
    title: sessionLabel(session),
    projectName: quick ? ALL_CHATS.copy.noProject : projectLabel(project),
    lastAt: activityAt(session),
    pinned: session.pinned,
    archived: session.archived,
    working: session.status === 'working',
    waiting: waiting.has(session.id),
    settled: settled.has(session.id),
    agent: agentOfSession(session, profiles),
  };
}

/** Every chat the app lists (not archived, not about to be, not a plain terminal), in a project the window knows. */
export function liveItems(st: { sessions: Readonly<Record<string, Session>>; projects: Readonly<Record<string, Project>>; pendingArchive: Readonly<Record<string, unknown>>; profiles: readonly Profile[] }, waiting: ReadonlySet<string>, settled: ReadonlySet<string> = NONE): AllChatItem[] {
  const out: AllChatItem[] = [];
  for (const x of Object.values(st.sessions)) {
    if (x.archived || st.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    const p = st.projects[x.projectId];
    if (!p || p.archived) continue;
    out.push(toItem(x, p, waiting, st.profiles, settled));
  }
  return out;
}

export interface ChatQuery {
  filter: AllChatsFilter;
  /** null = every project. */
  projectId: string | null;
  /** null = every CLI. */
  agent: AgentChoice | null;
  query: string;
  /** Chats whose messages matched the query (the search index), with the matching line. */
  hits?: ReadonlyMap<string, string>;
}

export const matchesFilter = (c: AllChatItem, f: AllChatsFilter): boolean =>
  f === 'archived' ? c.archived
    : c.archived ? false
      : f === 'active' ? c.working || c.waiting
        : f === 'needsYou' ? c.waiting
          : f === 'pinned' ? c.pinned
            : f === 'settled' ? c.settled
            : true;

const blob = (c: AllChatItem): string => `${c.title}\n${c.projectName}\n${c.session.preview ?? ''}\n${c.session.model ?? ''}\n${c.agent ?? ''}`.toLowerCase();

/** The chats a query shows, unsorted. Words must all match (any order), in the title, project, first message, model or CLI; a message hit counts too. */
export function filterChats(items: readonly AllChatItem[], q: ChatQuery): AllChatItem[] {
  const words = q.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((c) => {
    if (!matchesFilter(c, q.filter)) return false;
    if (q.projectId !== null && (q.projectId === NO_PROJECT ? !c.quick : c.project.id !== q.projectId)) return false;
    if (q.agent !== null && c.agent !== q.agent) return false;
    if (words.length === 0) return true;
    if (q.hits?.has(c.id)) return true;
    const b = blob(c);
    return words.every((w) => b.includes(w));
  });
}

export function sortChats(items: AllChatItem[], sort: AllChatsSort): AllChatItem[] {
  const recent = (a: AllChatItem, b: AllChatItem) => b.lastAt - a.lastAt || a.id.localeCompare(b.id);
  if (sort === 'name') return items.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || recent(a, b));
  if (sort === 'project') return items.sort((a, b) => Number(a.quick) - Number(b.quick) || a.projectName.localeCompare(b.projectName, undefined, { sensitivity: 'base' }) || recent(a, b));
  return items.sort(recent);
}

export const listChats = (items: readonly AllChatItem[], q: ChatQuery, sort: AllChatsSort): AllChatItem[] => sortChats(filterChats(items, q), sort);

/**
 * How many chats each top filter would show (the counts on the filter tabs): the same project, agent and search the list applies, so a tab's
 * number and the list under it never disagree (ticket 1504). Archived chats are counted from `archivedItems` (null = not loaded yet: no number).
 */
export function filterCounts(items: readonly AllChatItem[], projectId: string | null, agent: AgentChoice | null, search: { query: string; hits?: ReadonlyMap<string, string> | undefined; archivedItems?: readonly AllChatItem[] | null } = { query: '' }): Record<AllChatsFilter, number> {
  const out = { all: 0, active: 0, needsYou: 0, pinned: 0, settled: 0, archived: 0 } as Record<AllChatsFilter, number>;
  for (const f of ALL_CHATS.filters) {
    const pool = f === 'archived' ? search.archivedItems ?? [] : items;
    out[f] = filterChats(pool, { filter: f, projectId, agent, query: search.query, ...(search.hits ? { hits: search.hits } : {}) }).length;
  }
  return out;
}

// ---- selection ----

export interface Selection { ids: ReadonlySet<string>; anchor: string | null }
export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

/** Click on a box (or Space, or ⌘-click): one chat in or out; it becomes the anchor of the next range. */
export function toggleOne(sel: Selection, id: string): Selection {
  const ids = new Set(sel.ids);
  if (ids.has(id)) ids.delete(id); else ids.add(id);
  return { ids, anchor: id };
}

/** Shift-click: every chat between the anchor and `id` in the order shown joins (the anchor stays). No anchor = just `id`. */
export function selectRange(sel: Selection, order: readonly string[], id: string): Selection {
  const to = order.indexOf(id);
  const from = sel.anchor ? order.indexOf(sel.anchor) : -1;
  if (to < 0) return sel;
  if (from < 0) return toggleOne(sel, id);
  const ids = new Set(sel.ids);
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) ids.add(order[i]!);
  return { ids, anchor: sel.anchor };
}

/** ⌘A: every chat shown; again when all are in = none. */
export function selectAll(sel: Selection, order: readonly string[]): Selection {
  const all = order.length > 0 && order.every((id) => sel.ids.has(id));
  return all ? EMPTY_SELECTION : { ids: new Set(order), anchor: order[0] ?? null };
}

/** A filter or search change keeps only the chats still shown (never acts on rows you cannot see). */
export function keepShown(sel: Selection, order: readonly string[]): Selection {
  if (sel.ids.size === 0) return sel;
  const shown = new Set(order);
  const ids = new Set([...sel.ids].filter((id) => shown.has(id)));
  if (ids.size === sel.ids.size) return sel;
  return { ids, anchor: sel.anchor && ids.has(sel.anchor) ? sel.anchor : null };
}

/** What the bulk bar can do with the chats picked: each action lists only the chats it applies to. Working chats are never archived in bulk. */
export interface BulkPlan { pin: string[]; unpin: string[]; archive: string[]; restore: string[]; workingLeft: number }
export function bulkPlan(items: readonly AllChatItem[], ids: ReadonlySet<string>): BulkPlan {
  const plan: BulkPlan = { pin: [], unpin: [], archive: [], restore: [], workingLeft: 0 };
  for (const c of items) {
    if (!ids.has(c.id)) continue;
    if (c.archived) { plan.restore.push(c.id); continue; }
    (c.pinned ? plan.unpin : plan.pin).push(c.id);
    if (c.working) plan.workingLeft++; else plan.archive.push(c.id);
  }
  return plan;
}

/** ticket 1264 (sweep D43): a message as plain text for the preview: no heading marks, emphasis, code ticks, fences or link syntax. Pure. */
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
