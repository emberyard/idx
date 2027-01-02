import { CHAT_MENU, type ChatActionId, keysFor } from '#config';
import { Copy, Ellipsis, ListFilter } from 'lucide-react';
import { type MenuEntry, oneLine } from '../ui';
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
  /** ticket 1949: Start fresh with notes stands in the ... menu itself, under This chat. */
  notes?: MenuEntry[];
  /** Sidebar: Move to top / up / down. */
  order?: MenuEntry[];
  /** ticket 1166: Commit… and Open pull request… (`shipMenuEntries`), after the frequent rows. */
  ship?: MenuEntry[];
  /** Rows only one list has (a chat with no project: Move to a project…), above the end group. */
  extra?: MenuEntry[];
  /** Ticket 1183 (R3-28 header, R3-29 row): a short top. Everything else sits under More. */
  surface?: 'header' | 'sidebar';
  /** ticket 2004: Find in chat (header only; the chat has to be on screen to be searched). */
  find?: MenuEntry[];
  /** Chats standing together: the one row that arranges them, moves this one or fills the view with it. */
  arrange?: MenuEntry[];
  /** ticket 1600: the header's Panels group (Changes, Work, This Mac, Phone ...). */
  panels?: MenuEntry[];
  /** ticket 1600: the "All actions..." row opens the command palette on this chat's actions (the full list `buildFullChatMenu` makes). */
  allActions?: () => void;
}

const sep = (id: string): MenuEntry => ({ kind: 'separator', id });
/** ticket 635 rule: red only for what cannot be undone. R2-67: Rewind is reversible (it starts a new chat and keeps this one), so no row here is red. */
const RED: readonly string[] = [];

/**
 * ticket 632 (menus audit, ticket 635): THE chat menu. The header ⋯ and the sidebar row (⋯ and right-click) call this with the actions from
 * `buildChatActions`, so every surface shows the same list in the same order: the frequent rows (at most CHAT_MENU.maxTopRows), Copy ▸,
 * More ▸, then Stop (only while running), Rewind… (red, it asks) and Archive (Undo toast). Rows that cannot work for this chat now are
 * left out (`tidyChatMenu`); one line per row, explanations are tooltips (DropdownMenu `descriptions="tooltip"`).
 */
export function buildChatMenu(acts: readonly ChatAction[], x: ChatMenuExtras): MenuEntry[] {
  if ((x.surface === 'header' || x.surface === 'sidebar') && x.allActions) return buildShortChatMenu(acts, x);
  return buildFullChatMenu(acts, x);
}

/**
 * ticket 1600: the header ... menu and the sidebar row menu. At most `CHAT_MENU.topRows` rows in three groups (This chat: Rename, Pin, Fork,
 * Copy (a submenu), Archive; View: Show terminal / Show chat (sidebar row), Pop out / Dock back; Work: Stop, Rewind; Retry is the button under the answer and in All actions), the header's Panels group, then ONE row, All actions...,
 * that opens the command palette on this chat's actions. Rows that cannot work now are left out (`tidyChatMenu`), as before.
 */
export function buildShortChatMenu(acts: readonly ChatAction[], x: ChatMenuExtras): MenuEntry[] {
  const pick = (...ids: ChatActionId[]) => chatMenuEntries(acts, ids)
    .map((e) => (e.kind === 'item' && e.destructive ? { ...e, destructive: false } : e));
  const all: MenuEntry = { kind: 'item', id: 'all-actions', label: CHAT_MENU.allActions, icon: ListFilter, tooltip: CHAT_MENU.allActionsHint, ...(x.surface === 'header' ? { keys: keysFor('palette') } : {}), onSelect: x.allActions ?? (() => undefined) };
  // A group is drawn only when it has a row: its label never hangs over nothing.
  const group = (id: string, label: string, rows: MenuEntry[]): MenuEntry[] => {
    const kept = tidyChatMenu(rows);
    return kept.length === 0 ? [] : [{ kind: 'label', id: `label-${id}`, label }, ...kept];
  };
  // Copy stays one row (a submenu): last answer, transcript, Markdown, chat ID, resume command and the extras of the surface.
  const copyRows = [...chatMenuEntries(acts, ['copyAnswer', 'copyTranscript', 'copyMarkdown', 'copyId', 'copyResume'], x.markdown ? { copyMarkdown: x.markdown } : {}), ...(x.copy ?? [])];
  const copyGroup: MenuEntry[] = copyRows.length > 0 ? [{ kind: 'item', id: 'copy-group', label: CHAT_MENU.copy, icon: Copy, submenu: copyRows, onSelect: () => undefined }] : [];
  return oneLine([
    ...group('chat', CHAT_MENU.groups.chat, [...pick('rename', 'pin', 'markUnread', 'fork'), ...copyGroup, ...(x.notes ?? []), ...pick('later', 'bringBack', 'archive')]),
    // ticket 1899: the header draws Chat | Terminal as its own switch, a hand's width from this menu, so only a sidebar row offers it here.
    ...group('view', CHAT_MENU.groups.view, x.surface === 'header' ? [...(x.find ?? []), ...pick('popOut', 'dockBack', 'goToWindow'), ...(x.arrange ?? [])] : pick('showTerminal', 'showChat', 'popOut', 'dockBack', 'goToWindow')),
    ...group('work', CHAT_MENU.groups.work, pick('sideQuestion', 'dismissError', 'stop', ...(x.inFront ? (['rewind'] as const) : []))),
    ...group('panels', CHAT_MENU.panels, x.panels ?? []),
    sep('sep-all'),
    all,
  ]);
}

/** The whole old menu (Copy, More, ship, order, extra ...). The header and the row now offer it as the palette's chat actions. */
export function buildFullChatMenu(acts: readonly ChatAction[], x: ChatMenuExtras): MenuEntry[] {
  const pick = (...ids: ChatActionId[]) => chatMenuEntries(acts, ids, x.markdown ? { copyMarkdown: x.markdown } : {})
    .map((e) => (e.kind === 'item' && e.destructive && !RED.includes(acts.find((a) => a.entryId === e.id)?.id ?? '') ? { ...e, destructive: false } : e));
  const copy = [...pick('copyAnswer', 'copyTranscript', 'copyMarkdown', 'copyId', 'copyResume'), ...(x.copy ?? [])];
  if (x.surface === 'header' || x.surface === 'sidebar') {
    // ticket 1476: Show terminal / Show chat (⌥⌘.) is a top row: under More ▸ the owner could not find how to run a chat in its terminal.
    const more = [...(x.notes ?? []), ...pick('runShell'), ...(x.more ?? [])];
    const top = x.surface === 'header' ? pick('rename', 'pin', 'markUnread', 'fork', 'showTerminal', 'showChat', 'archive') : pick('rename', 'pin', 'markUnread', 'showTerminal', 'showChat', 'archive', 'popOut');
    const buried = tidyChatMenu([
      ...pick('sideQuestion', 'openColumn', 'useDefaultName', 'later', 'bringBack', ...(x.surface === 'sidebar' ? (['fork', 'forkTo', 'continueElsewhere'] as const) : (['forkTo', 'continueElsewhere'] as const)), ...(x.inFront ? (['retry'] as const) : []), 'goToWindow', 'dockBack', ...(x.surface === 'header' ? (['popOut'] as const) : [])),
      ...(x.ship ?? []),
      ...(x.order ?? []),
      ...(x.extra ?? []),
      ...(copy.length > 0 ? [{ kind: 'item' as const, id: 'copy-group', label: CHAT_MENU.copy, icon: Copy, submenu: copy, onSelect: () => undefined }] : []),
      ...more,
      ...pick('dismissError', 'stop', ...(x.inFront ? (['rewind'] as const) : [])),
    ]);
    return oneLine(tidyChatMenu([
      ...top,
      ...(buried.length > 0 ? [sep('sep-more'), { kind: 'item' as const, id: 'more-group', label: CHAT_MENU.more, icon: Ellipsis, submenu: buried, onSelect: () => undefined }] : []),
    ]));
  }
  return oneLine(tidyChatMenu([
    ...pick('openColumn'),
    sep('sep-column'),
    ...pick('rename', 'useDefaultName', 'pin', 'markUnread', 'later', 'bringBack', 'sideQuestion', 'fork', 'forkTo', 'continueElsewhere', ...(x.inFront ? (['retry'] as const) : []), 'goToWindow', 'dockBack', 'popOut'),
    ...(x.ship && x.ship.length > 0 ? [sep('sep-ship'), ...x.ship] : []),
    sep('sep-groups'),
    { kind: 'item', id: 'copy-group', label: CHAT_MENU.copy, icon: Copy, submenu: copy, onSelect: () => undefined },
    ...(x.order && x.order.length > 0 ? [sep('sep-move'), ...x.order] : []),
    sep('sep-more'),
    { kind: 'item', id: 'more-group', label: CHAT_MENU.more, icon: Ellipsis, submenu: [...pick('showTerminal', 'showChat', 'runShell'), ...(x.notes ?? []), ...(x.more ?? [])], onSelect: () => undefined },
    ...(x.extra ?? []),
    sep('sep-end'),
    ...pick('dismissError', 'stop', ...(x.inFront ? (['rewind'] as const) : []), 'archive'),
  ]));
}
