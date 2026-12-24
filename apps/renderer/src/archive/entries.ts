import { ARCHIVE_PAGE, GLOSSARY } from '#config';
import type { Project, Session } from '../host/rpc';
import { isQuickChat, isSandbox, projectLabel, SANDBOX_LABEL, sessionLabel } from '../store/selectors';

/** ticket 174: what the Archive page, ⌘K and the sidebar count list. */
export type ArchiveGroup = 'Projects' | 'Sandboxes' | 'Chats';
export const ARCHIVE_GROUPS: readonly ArchiveGroup[] = ['Projects', 'Sandboxes', 'Chats'];

export interface ArchiveEntry {
  /** 'project:<id>' or 'session:<id>' (unique across both). */
  key: string;
  kind: 'project' | 'session';
  group: ArchiveGroup;
  id: string;
  projectId: string;
  title: string;
  /** Where it lives: a folder path, "Sandbox", "Chat", or the project a chat belongs to. */
  where: string;
  /** When it was archived; null for items archived before the host recorded it (then `lastAt` stands in). */
  archivedAt: number | null;
  reason: 'you' | 'idle' | 'empty' | null;
  lastAt: number;
  project?: Project;
  session?: Session;
}

export const projectEntry = (p: Project): ArchiveEntry => ({
  key: `project:${p.id}`, kind: 'project', id: p.id, projectId: p.id, project: p,
  group: isQuickChat(p) ? 'Chats' : isSandbox(p) ? 'Sandboxes' : 'Projects',
  title: projectLabel(p), where: isQuickChat(p) ? GLOSSARY.chat : isSandbox(p) ? SANDBOX_LABEL : p.path,
  archivedAt: p.archivedAt ?? null, reason: p.archivedReason ?? null, lastAt: p.lastOpenedAt,
});

export const sessionEntry = (s: Session, home: Project | undefined): ArchiveEntry => ({
  key: `session:${s.id}`, kind: 'session', id: s.id, projectId: s.projectId, session: s,
  group: 'Chats', title: sessionLabel(s), where: home ? projectLabel(home) : s.fromProject ? ARCHIVE_PAGE.deletedProject(s.fromProject) : 'Unknown project',
  archivedAt: s.archivedAt ?? null, reason: s.archivedReason ?? null, lastAt: s.lastEventAt,
});

/**
 * Archived projects and chats as one list. A quick chat is a chat (group Chats) whichever way it was archived; a chat
 * that sits in an archived quick chat is that entry, not a second one. Shells are never listed.
 */
export function buildArchive(projects: readonly Project[], sessions: readonly Session[]): ArchiveEntry[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const out: ArchiveEntry[] = [];
  for (const p of projects) {
    if (!p.archived) continue;
    out.push(projectEntry(p));
  }
  for (const s of sessions) {
    if (!s.archived || s.kind === 'shell') continue;
    const home = byId.get(s.projectId);
    if (home?.archived && isQuickChat(home)) continue;
    out.push(sessionEntry(s, home));
  }
  return out.sort((a, b) => (b.archivedAt ?? b.lastAt) - (a.archivedAt ?? a.lastAt));
}

/** "auto-archived: idle 14 days" or "archived by you"; an item from before the host kept this says only that it is archived. */
export function reasonText(e: Pick<ArchiveEntry, 'reason'>, idleDays?: number): string {
  if (e.reason === 'idle') return idleDays && idleDays > 0 ? `auto-archived: idle ${idleDays} days` : 'auto-archived: idle';
  if (e.reason === 'empty') return 'auto-archived: empty chat';
  return e.reason === 'you' ? 'archived by you' : 'archived';
}

export const matchesArchive = (e: ArchiveEntry, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return !q || `${e.title} ${e.where}`.toLowerCase().includes(q);
};

/** ticket 455: the Archive table's sortable columns. */
export type ArchiveSortKey = 'name' | 'kind' | 'project' | 'archived' | 'by';
export interface ArchiveSort { key: ArchiveSortKey; dir: 'asc' | 'desc' }
export const DEFAULT_ARCHIVE_SORT: ArchiveSort = { key: 'archived', dir: 'desc' };

/** The text each column sorts (and shows) by. */
export const archiveCell = (e: ArchiveEntry, key: ArchiveSortKey, idleDays?: number): string | number => {
  switch (key) {
    case 'name': return e.title;
    case 'kind': return e.group;
    case 'project': return e.where;
    case 'by': return reasonText(e, idleDays);
    case 'archived': return e.archivedAt ?? e.lastAt;
  }
};

export function sortArchive(entries: readonly ArchiveEntry[], sort: ArchiveSort, idleDays?: number): ArchiveEntry[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    const x = archiveCell(a, sort.key, idleDays);
    const y = archiveCell(b, sort.key, idleDays);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true });
    return c !== 0 ? c * sign : a.key.localeCompare(b.key);
  });
}

/** ticket 655: chats are never deleted (archive only). Delete… (after its confirm) is for project and sandbox rows only. */
export function canDelete(e: Pick<ArchiveEntry, 'kind' | 'group'>): boolean {
  return e.kind === 'project' && e.group !== 'Chats';
}
