import type { Session } from '../host/rpc';
import { type BrowserSort, chatsByProject, isRunning, projectLabel, type ProjectInfo } from '../store/selectors';
import type { IdxState } from '../store/store';

/** One row of the Projects table: the project, and how many of its chats need you and how many are working. */
export interface ProjectRow { info: ProjectInfo; needs: number; working: number }

/** Working chats per project, from the same listed chats the sidebar shows (archived, being archived and shell rows are not chats). */
export function workingByProject(s: Pick<IdxState, 'sessions' | 'pendingArchive'> & Partial<Pick<IdxState, 'chatAgents'>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, chats] of chatsByProject(s)) {
    const n = chats.filter((x: Session) => isRunning(s, x)).length;
    if (n > 0) out.set(id, n);
  }
  return out;
}

/**
 * The table's rows. `needs` comes from the single Needs you list (`needsYouByProject(useNeedsYouList())`), the number the sidebar group and the Inbox
 * show; nothing here counts what waits on its own.
 */
export function projectRows(infos: readonly ProjectInfo[], needs: ReadonlyMap<string, number>, working: ReadonlyMap<string, number>): ProjectRow[] {
  return infos.map((info) => ({ info, needs: needs.get(info.project.id) ?? 0, working: working.get(info.project.id) ?? 0 }));
}

/** Search by name or path, then order: Recent (newest activity), Name, or Needs you (most waiting first, then working, then newest). */
export function sortProjectRows(rows: readonly ProjectRow[], filter: string, sort: BrowserSort): ProjectRow[] {
  const q = filter.trim().toLowerCase();
  const hit = q ? rows.filter((r) => projectLabel(r.info.project).toLowerCase().includes(q) || r.info.project.path.toLowerCase().includes(q)) : [...rows];
  const byName = (a: ProjectRow, b: ProjectRow) => projectLabel(a.info.project).localeCompare(projectLabel(b.info.project));
  return hit.sort(sort === 'name' ? byName
    : sort === 'status' ? (a, b) => b.needs - a.needs || b.working - a.working || b.info.lastAt - a.info.lastAt || byName(a, b)
      : (a, b) => b.info.lastAt - a.info.lastAt || byName(a, b));
}
