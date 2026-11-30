/**
 * The menu-bar item: a title (working / needs you) and a short list grouped by project.
 * No Electron here, so the shape can be tested on its own. The tray turns it into a native menu.
 */
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { ENV_HIDE_WINDOWS } from '@idx/protocol/config-desktop';
import { menuBarTitle, orderByProjectNewest } from '@idx/protocol/attention-inbox';
import type { AttentionItem, WaitingWorker } from '../host/host-api';

export interface MenuChat {
  id: string;
  projectId: string;
  title: string;
  /** The chat Open focuses. Absent for a row that cannot be opened. */
  openSessionId?: string;
  /** Set when Allow and Deny can answer this exact request. */
  permissionId?: string;
  at: number;
}

export type MenuBarAction =
  | { type: 'allow'; sessionId: string; permissionId: string }
  | { type: 'deny'; sessionId: string; permissionId: string }
  | { type: 'open'; projectId: string; sessionId: string }
  | { type: 'inbox' };

export type MenuBarEntry =
  | { kind: 'item'; label: string; enabled: boolean; action?: MenuBarAction; submenu?: MenuBarEntry[] }
  | { kind: 'sep' };

/** `title` is the hover text and the first menu row; `barText` is what sits in the menu bar beside the mark ('' = the mark alone). */
export interface MenuBarModel { title: string; barText: string; items: MenuBarEntry[] }

/** ticket 1503: nothing working and nothing waiting shows the mark alone; words appear only when there is a count to read. */
export const menuBarText = (working: number, needs: number, title: string): string => (working > 0 || needs > 0 ? title : '');

/** ticket 1503: a run that keeps its windows off screen (scratch copies driven by checks) puts nothing in the menu bar either. */
export const menuBarOff = (env: Readonly<Record<string, string | undefined>>): boolean => env[ENV_HIDE_WINDOWS] === '1';

const NEEDS = new Set(['permission', 'question', 'error']);

/** How many chats need you. A finished reply is not one of them. One chat counts once. */
export function needsCount(items: readonly AttentionItem[]): number {
  const seen = new Set<string>();
  for (const item of items) if (NEEDS.has(item.kind)) seen.add(item.sessionId);
  return seen.size;
}

/**
 * Needs-you chats, then waiting workers that are not already in that list.
 * Newest by project. At most a short list: the menu is a glance, the inbox is the whole thing.
 */
export function menuChats(o: {
  attention: readonly AttentionItem[];
  titles: Readonly<Record<string, string>>;
  pending: Readonly<Record<string, string | undefined>>;
  workers: readonly WaitingWorker[];
}): MenuChat[] {
  const needsIds = new Set(o.attention.filter((i) => NEEDS.has(i.kind)).map((i) => i.sessionId));
  const chats: MenuChat[] = [];
  const seen = new Set<string>();
  for (const item of o.attention) {
    if (!NEEDS.has(item.kind) || seen.has(item.sessionId)) continue;
    seen.add(item.sessionId);
    const permissionId = item.kind === 'permission' ? o.pending[item.sessionId] : undefined;
    chats.push({
      id: item.sessionId, projectId: item.projectId, at: Number(item.since) || 0,
      title: o.titles[item.sessionId]?.trim() || item.summary?.trim() || ATTENTION_INBOX.copy.projectFallback,
      openSessionId: item.sessionId, ...(permissionId ? { permissionId } : {}),
    });
  }
  for (const w of o.workers) {
    if (w.sessionId && needsIds.has(w.sessionId)) continue;
    chats.push({
      id: `worker:${w.childId}`, projectId: w.projectId, at: w.createdAt, title: w.task.trim() || (w.state === 'queued' ? ATTENTION_INBOX.copy.workerQueued : ATTENTION_INBOX.copy.workerNeeds),
      openSessionId: w.sessionId ?? w.mainId,
    });
  }
  return orderByProjectNewest(chats).slice(0, 20);
}

/** The title and the menu. Chats are already in inbox order. */
export function menuBarModel(o: { working: number; needs: number; projectName: (id: string) => string | undefined; chats: readonly MenuChat[] }): MenuBarModel {
  const title = menuBarTitle(o.working, o.needs);
  const barText = menuBarText(o.working, o.needs, title);
  const inbox: MenuBarEntry = { kind: 'item', label: ATTENTION_INBOX.copy.openInbox, enabled: true, action: { type: 'inbox' } };
  if (o.chats.length === 0) {
    return { title, barText, items: [{ kind: 'item', label: ATTENTION_INBOX.copy.allClear, enabled: false }, { kind: 'sep' }, inbox] };
  }
  const items: MenuBarEntry[] = [];
  let lastProject = '';
  for (const chat of o.chats) {
    if (chat.projectId !== lastProject) {
      if (items.length > 0) items.push({ kind: 'sep' });
      items.push({ kind: 'item', label: o.projectName(chat.projectId) || ATTENTION_INBOX.copy.projectFallback, enabled: false });
      lastProject = chat.projectId;
    }
    items.push(chatEntry(chat));
  }
  items.push({ kind: 'sep' }, inbox);
  return { title, barText, items };
}

function chatEntry(chat: MenuChat): MenuBarEntry {
  const open = chat.openSessionId ? { type: 'open' as const, projectId: chat.projectId, sessionId: chat.openSessionId } : undefined;
  if (chat.permissionId && chat.openSessionId) {
    const sessionId = chat.openSessionId;
    const permissionId = chat.permissionId;
    return {
      kind: 'item', label: chat.title, enabled: true,
      submenu: [
        { kind: 'item', label: ATTENTION_INBOX.copy.allow, enabled: true, action: { type: 'allow', sessionId, permissionId } },
        { kind: 'item', label: ATTENTION_INBOX.copy.deny, enabled: true, action: { type: 'deny', sessionId, permissionId } },
        { kind: 'item', label: ATTENTION_INBOX.copy.open, enabled: true, action: { type: 'open', projectId: chat.projectId, sessionId } },
      ],
    };
  }
  return { kind: 'item', label: chat.title, enabled: open !== undefined, ...(open ? { action: open } : {}) };
}
