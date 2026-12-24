import type { MenuItemConstructorOptions } from 'electron';
import { DATA_REMOVAL, HELP_MENU, UPDATE_NOTICE } from '@idx/protocol/config-desktop';
import { ABOUT, CHAT_ACTIONS, CHAT_STOP, PANEL_MENU, PROJECT_MENU, WHATS_NEW, OBSERVABILITY, WINDOW_PLACE, menuBarLabel, projectSlotKeys, sessionSlotKeys, slotMenuLabel, type ShortcutId, shortcutAccelerator, shortcutInfo } from '@idx/protocol/config';
import { GUIDE } from '@idx/protocol/config-guide';
import { TILES } from '@idx/protocol/config-tiles';
import type { MenuCommand, ProjectSlot, UpdateStatus } from '../../shared/bridge';

export interface AppMenuDeps {
  appName: string;
  isDev: boolean;
  send(cmd: MenuCommand): void;
  newWindow(): void;
  /** Polish A: Window ▸ Reopen Closed Window. */
  reopenClosedWindow(): void;
  /** Ticket 165: Window ▸ Lock Window to Its Project (toggles the focused window's opt-in lock). */
  toggleWindowLock(): void;
  /** Ticket 719: Window ▸ Re-attach. Moves the focused window's project back into the main window. */
  reattach(): void;
  checkForUpdates(): void;
  /** IDX-226: the update state the item shows, and the action when an update is ready (default: a plain check item). */
  update?: UpdateStatus;
  installUpdate?(): void;
  openExternal(url: string): void;
  /** Accelerator spelling. Omitted means macOS (`Cmd`). The running app passes `process.platform`. */
  platform?: string;
}

/** IDX-226: the app-menu item follows the update state, so the menu says the same as the sidebar footer and About. */
export function updateMenuItem(s: UpdateStatus | undefined): { label: string; enabled: boolean; action: 'check' | 'install' | 'none' } {
  const N = UPDATE_NOTICE;
  switch (s?.phase) {
    case 'checking': return { label: N.menuChecking, enabled: false, action: 'none' };
    case 'available': return { label: N.menuDownloading(s.version, 0), enabled: false, action: 'none' };
    case 'downloading': return { label: N.menuDownloading(s.version, s.percent), enabled: false, action: 'none' };
    case 'ready': return s.checking ? { label: N.menuChecking, enabled: false, action: 'none' } : { label: N.menuRestart(s.version), enabled: true, action: 'install' };
    case 'installing': return { label: N.menuInstalling, enabled: false, action: 'none' };
    case 'error': return { label: N.menuRetry, enabled: true, action: 'check' };
    default: return { label: N.menuCheck, enabled: true, action: 'check' };
  }
}

const SLOTS: readonly ProjectSlot[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const sep: MenuItemConstructorOptions = { type: 'separator' };
/** Accelerator of a `SHORTCUTS` row (config.ts): the menu never spells a key itself. */
const accel = (id: ShortcutId, platform = 'darwin'): string => shortcutAccelerator(shortcutInfo(id).keys[0] ?? '', platform);

/** IDX-529: Chat-menu items for the chat actions on the menu bar that have no shortcut (Retry last answer, Rewind…, Stop chat). */
function keylessChatItems(d: AppMenuDeps): MenuItemConstructorOptions[] {
  return Object.values(CHAT_ACTIONS).flatMap((a): MenuItemConstructorOptions[] =>
    typeof a === 'object' && 'command' in a && a.on.includes('menubar') ? [{ label: menuBarLabel(a.label), click: () => d.send(a.command as MenuCommand) }] : []);
}

export function buildAppMenuTemplate(d: AppMenuDeps): MenuItemConstructorOptions[] {
  const platform = d.platform ?? 'darwin';
  const scAccel = (id: ShortcutId): string => accel(id, platform);
  /** A renderer shortcut: label, accelerator and command all come from the shortcut table. */
  const sc = (id: ShortcutId): MenuItemConstructorOptions => {
    const s = shortcutInfo(id);
    const command = s.command as MenuCommand | undefined;
    return { label: s.menuLabel ?? s.label, accelerator: scAccel(id), ...(command ? { click: () => d.send(command) } : {}) };
  };
  return [
    {
      label: d.appName,
      submenu: [
        // IDX-33: Settings ▸ About (version, build, notices, the non-affiliation line), not the bare native panel.
        { label: `About ${d.appName}`, click: () => d.send(ABOUT.menuCommand) },
        (() => {
          const u = updateMenuItem(d.update);
          return { label: u.label, enabled: u.enabled, click: () => { if (u.action === 'install' && d.installUpdate) d.installUpdate(); else d.checkForUpdates(); } };
        })(),
        sep,
        sc('settings.open'),
        sep,
        // Services, Hide, and Hide Others exist only in the macOS app menu. Electron rejects those roles elsewhere.
        ...(platform === 'darwin'
          ? [{ role: 'services' as const }, sep, { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, sep]
          : []),
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        sc('chat.new'),
        sc('session.new'),
        sc('sandbox.new'),
        sc('claude.terminal'),
        { ...sc('window.new'), click: () => d.newWindow() },
        sc('project.open'),
        sep,
        sc('tab.reopen'),
        sep,
        sc('close.focused'),
        { role: 'close', accelerator: scAccel('window.close') },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        sep,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        // Pinned (the role's macOS default) so it can never drift onto ⌘⇧V, which pastes the last screenshot.
        { role: 'pasteAndMatchStyle', accelerator: scAccel('edit.pasteMatchStyle') },
        sc('composer.pasteScreenshot'),
        sc('terminal.copyOutput'),
        sc('terminal.clear'),
        { role: 'delete' },
        // IDX-1247: the native role. ⌘A reaches the focused field as the OS's own select-all (a text box, a field, an editable block, the
        // Browser panel's page). A terminal takes ⌘A in its own key handler first (whole scrollback) and stops it there. The old custom item
        // round-tripped through the renderer and selected nothing when focus was not exactly where it guessed.
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        sc('palette'),
        sc('sidebar.toggle'),
        sc('panel.toggle'),
        sc('panel.maximize'),
        // Ticket 530: one submenu (Simpler IDX keeps the View menu short) with a shortcut per tab, plus the panel's Pop out.
        {
          label: PANEL_MENU.viewMenu,
          submenu: [
            ...PANEL_MENU.tabs.map((t) => sc(t.shortcut)),
            sep,
            { label: menuBarLabel(PANEL_MENU.popOutMenu), click: () => d.send(PANEL_MENU.popOutCommand) },
          ],
        },
        sc('drawer.toggle'),
        sep,
        sc('view.popOut'),
        sc('view.dockBack'),
        sep,
        // IDX-211: Display size, not Electron's raw page zoom: the renderer steps its setting (per window) and main applies it.
        sc('view.zoomReset'),
        sc('terminal.fontBigger'),
        sc('terminal.fontSmaller'),
        sc('terminal.fontReset'),
        sc('view.zoomIn'),
        // ⌘= is the unshifted twin of ⌘+ (US layouts): a hidden item keeps it working while a native view has focus.
        { label: 'Zoom In', accelerator: shortcutAccelerator(shortcutInfo('view.zoomIn').keys[1] ?? '', platform), visible: false, click: () => d.send('display-bigger') },
        sc('view.zoomOut'),
        sep,
        { role: 'togglefullscreen', accelerator: scAccel('view.fullscreen') },
        ...(d.isDev ? [sep, { role: 'reload' } as MenuItemConstructorOptions, { role: 'toggleDevTools' } as MenuItemConstructorOptions] : []),
      ],
    },
    {
      label: 'Chat',
      submenu: [
        sc('composer.focus'),
        sc('turn.stop'),
        sc('column.new'),
        sep,
        sc('session.rename'),
        sc('session.fork'),
        sc('session.archive'),
        // IDX-529: the chat actions that have no key (labels from the one CHAT_ACTIONS table; the renderer runs them or says why not).
        ...keylessChatItems(d),
        sep,
        sc('answer.copy'),
        sc('session.copyTranscript'),
        sc('session.copyMarkdown'),
        sc('shell.runLast'),
        sc('transcript.find'),
        sc('transcript.jumpLatest'),
        sc('transcript.prevPrompt'),
        sc('transcript.nextPrompt'),
        sc('chat.width'),
        sep,
        sc('detail.cycle'),
        sc('folds.expandAll'),
        sc('folds.collapseAll'),
      ],
    },
    {
      // ticket 639: the project menu's rows that need no place on screen, for the project in front (the renderer runs the row by id).
      label: PROJECT_MENU.menuBar,
      submenu: PROJECT_MENU.menuBarRows.flatMap((r): MenuItemConstructorOptions[] => [
        ...(r.id === 'pin' || r.id === 'close' ? [sep] : []),
        { label: menuBarLabel(r.label), click: () => d.send(PROJECT_MENU.commands[r.id]) },
      ]),
    },
    {
      label: 'Go',
      submenu: [
        sc('inbox.go'),
        sc('projects.go'),
        sc('chats.go'),
        sc('activity.go'),
        sc('attention.next'),
        sc('attention.prev'),
        sc('review.next'),
        sep,
        sc('project.prev'),
        sc('project.next'),
        sc('project.quickSwitch'),
        sc('session.prev'),
        sc('session.next'),
        sc('column.prev'),
        sc('column.next'),
        sep,
        // ticket 298: move the focused row, column or tab (the keys and commands come from the shortcut table).
        sc('sidebar.moveUp'),
        sc('sidebar.moveDown'),
        sc('tab.moveLeft'),
        sc('tab.moveRight'),
        sep,
        ...SLOTS.map((n): MenuItemConstructorOptions => ({ label: slotMenuLabel('project.switch', n), accelerator: shortcutAccelerator(projectSlotKeys(n), platform), click: () => d.send(`select-project-${n}`) })),
        sep,
        ...SLOTS.map((n): MenuItemConstructorOptions => ({ label: slotMenuLabel('session.switch', n), accelerator: shortcutAccelerator(sessionSlotKeys(n), platform), click: () => d.send(`select-session-${n}`) })),
      ],
    },
    {
      // macOS still appends its window list to a role menu with an explicit submenu.
      role: 'windowMenu',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        sep,
        { label: 'Reopen Closed Window', click: () => d.reopenClosedWindow() },
        { label: menuBarLabel(WINDOW_PLACE.reattach), click: () => d.reattach() },
        { label: menuBarLabel(TILES.copy.moveScreen), click: () => d.send(TILES.commands.moveScreen) },
        { label: menuBarLabel(TILES.copy.swapNext), click: () => d.send(TILES.commands.swapNext) },
        { label: menuBarLabel(TILES.copy.maximise), click: () => d.send(TILES.commands.maximise) },
        { label: menuBarLabel(TILES.copy.restore), click: () => d.send(TILES.commands.restore) },
        { label: menuBarLabel(TILES.copy.wider), click: () => d.send(TILES.commands.wider) },
        { label: menuBarLabel(TILES.copy.narrower), click: () => d.send(TILES.commands.narrower) },
        { label: menuBarLabel(TILES.copy.taller), click: () => d.send(TILES.commands.taller) },
        { label: menuBarLabel(TILES.copy.shorter), click: () => d.send(TILES.commands.shorter) },
        { label: 'Lock Window to Its Project', click: () => d.toggleWindowLock() },
        sep,
        { role: 'front' },
      ],
    },
    {
      role: 'help',
      submenu: [
        sc('shortcuts.guide'),
        { label: GUIDE.menuLabel, click: () => d.send(GUIDE.menuCommand) },
        // ticket 639: What closing means… left the chat menu for Help.
        { label: menuBarLabel(CHAT_STOP.closing.menu), click: () => d.send(CHAT_STOP.closing.menuCommand) },
        sep,
        { label: HELP_MENU.website(d.appName), click: () => d.openExternal(ABOUT.siteUrl) },
        { label: HELP_MENU.whatsNew(d.appName), click: () => d.send(WHATS_NEW.menuCommand) },
        { label: HELP_MENU.releaseNotes, click: () => d.openExternal(HELP_MENU.releaseNotesUrl) },
        sep,
        // IDX-67: builds a local diagnostics zip (preview first, saved to ~/Downloads); nothing is uploaded.
        { label: HELP_MENU.reportIssue, click: () => d.send(OBSERVABILITY.menuCommand) },
        // IDX-1680: Diagnostics is not in the Settings list; this and ⌘K open it.
        { label: HELP_MENU.diagnostics, click: () => d.send(OBSERVABILITY.diagnosticsCommand) },
        sep,
        // IDX-51: opens Settings ▸ Data & privacy, which explains uninstalling and offers Remove all IDX data….
        { label: DATA_REMOVAL.menuLabel(d.appName), click: () => d.send(DATA_REMOVAL.menuCommand) },
      ],
    },
  ];
}
