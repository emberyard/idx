import { CHAT_MENU, type ChatActionId } from '#config';
import { Copy, Ellipsis } from 'lucide-react';
import type { MenuEntry } from '../ui';
import { type ChatAction, chatMenuEntries } from './chatActions';
import { tidyChatMenu } from './chatMenuModel';

/** What a surface adds to the one chat menu (each list lands in its group; empty lists add nothing). */
export interface ChatMenuExtras {
  /** The chat in front of this window: Retry and Rewind act on it only. */
  inFront: boolean;
  /** Replaces Copy session as Markdown's own list (the header offers whole / last answer / last turns). */
  markdown?: MenuEntry[];
  /** More rows under Copy ▸ (Copy terminal output). */
  copy?: MenuEntry[];
  /** More rows under More ▸ (header: background jobs, context, rules, MCP, phone, start over, open-as, closing help, Open in). */
  more?: MenuEntry[];
  /** Sidebar: Move to top / up / down. */
  order?: MenuEntry[];
  /** Rows only one list has (a chat with no project: Move to a project…), above the end group. */
  extra?: MenuEntry[];
}

const sep = (id: string): MenuEntry => ({ kind: 'separator', id });
/** ticket 635 rule: red only for what cannot be undone (Rewind). Retry, Stop and Archive (Undo toast) are plain rows. */
const RED: readonly string[] = ['rewind'];

/**
 * ticket 632 (menus audit, ticket 635): THE chat menu. The header ⋯ and the sidebar row (⋯ and right-click) call this with the actions from
 * `buildChatActions`, so every surface shows the same list in the same order: the frequent rows (at most CHAT_MENU.maxTopRows), Copy ▸,
 * More ▸, then Stop (only while running), Rewind… (red, it asks) and Archive (Undo toast). Rows that cannot work for this chat now are
 * left out (`tidyChatMenu`); one line per row, explanations are tooltips (DropdownMenu `descriptions="tooltip"`).
 */
export function buildChatMenu(acts: readonly ChatAction[], x: ChatMenuExtras): MenuEntry[] {
  const pick = (...ids: ChatActionId[]) => chatMenuEntries(acts, ids, x.markdown ? { copyMarkdown: x.markdown } : {})
    .map((e) => (e.kind === 'item' && e.destructive && !RED.includes(acts.find((a) => a.entryId === e.id)?.id ?? '') ? { ...e, destructive: false } : e));
  const copy = [...pick('copyAnswer', 'copyTranscript', 'copyMarkdown', 'copyId', 'copyResume'), ...(x.copy ?? [])];
  const more = [...pick('snooze', 'clearSnooze', 'expect', 'showTerminal', 'showChat', 'runShell'), ...(x.more ?? [])];
  return oneLine(tidyChatMenu([
    ...pick('openColumn'),
    sep('sep-column'),
    ...pick('rename', 'pin', 'comeBack', 'clearComeBack', 'park', 'unpark', 'markHandled', 'fork', ...(x.inFront ? (['retry'] as const) : []), 'goToWindow', 'dockBack', 'popOut'),
    sep('sep-groups'),
    { kind: 'item', id: 'copy-group', label: CHAT_MENU.copy, icon: Copy, submenu: copy, onSelect: () => undefined },
    ...(x.order && x.order.length > 0 ? [sep('sep-move'), ...x.order] : []),
    sep('sep-more'),
    { kind: 'item', id: 'more-group', label: CHAT_MENU.more, icon: Ellipsis, submenu: more, onSelect: () => undefined },
    ...(x.extra ?? []),
    sep('sep-end'),
    ...pick('stop', ...(x.inFront ? (['rewind'] as const) : []), 'archive'),
  ]));
}

/** One line per row: a row's description becomes its tooltip (submenus too), whichever surface draws the menu. */
function oneLine(list: MenuEntry[]): MenuEntry[] {
  return list.map((e) => {
    if (e.kind !== 'item') return e;
    const { description, ...rest } = e;
    return { ...rest, ...(description ? { tooltip: description } : {}), ...(e.submenu ? { submenu: oneLine(e.submenu) } : {}) };
  });
}
