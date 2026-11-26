import { ALL_CHATS, CLOSE_MANY, ACTION_COPY, AGENT_CHOICE_LABEL, GLOSSARY, OUTSIDE_CHATS, GROK_START, NEW_CHAT_CLI, OPEN_MODE, PROJECT_ACCENT, PROJECT_MENU, TRUST, TRUST_LEVELS, SIDEBAR_NAV, WINDOW_PLACE, keysFor } from '#config';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import { Archive, ArchiveRestore, Search, Bot, ArrowRightFromLine, ArrowRightToLine, ArrowUpDown, AppWindow, Ellipsis, ExternalLink, FolderInput, Import, ListChecks, Lock, Pencil, Pin, PinOff, Plus, Settings2, ShieldCheck, SquareTerminal, Trash2, X } from 'lucide-react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import type { Actions } from '../store/actions';
import { projectTrust } from '../store/modes';
import { setProjectStartCli } from '../store/profiles';
import { grokEffortChoices, knownGrokModels, setProjectGrokPin } from '../store/grokStart';
import { isSandbox, projectLabel } from '../store/selectors';
import { useTrustDialog } from '../settings/TrustSettings';
import { useSetupDialog } from '../chat/WorktreeDialogs';
import type { IdxState } from '../store/store';
import { windowLabel } from './windowLabel';
import { useBgAgentsView } from '../bgagents/state';
import { labs } from '../store/labs';
import { type MenuEntry, menuModel } from '../ui';
import { chosenSlot, setProjectAccent } from '../lib/projectAccent';
import { resolveSurface, setProjectSurface, usePrefs } from '../theme/prefs';
import { swatchIcon } from './swatch';

/** ticket 113: what a place is called in its menus ("New chat in this sandbox"). A quick chat is a sandbox too. */
export const placeNoun = (p: Pick<Project, 'kind'> | undefined): 'project' | 'sandbox' => (isSandbox(p) ? 'sandbox' : 'project');

export interface PlaceMenuOptions {
  /** Starts an inline rename where the menu was opened. A list with no inline rename (the Projects page, the project browser) leaves it out. */
  rename?: (() => void) | undefined;
  /** ticket 298: Move to top / up / down for the group this row sits in (the sidebar's lists; none elsewhere). */
  move?: MenuEntry[] | undefined;
  /** D4 "Open in" entries for the folder (Finder and installed editors). */
  openIn(absPath: string): MenuEntry[];
  /** ticket 165: where else this project can go (open elsewhere → Bring Here; other windows → Move to Window). */
  places?: PlaceTargets | undefined;
  /** The strip's Close (this window only); other surfaces have no tab to close. */
  close?: (() => void) | undefined;
}

const trustWord = (projectId: string): string => {
  const { level, own } = projectTrust(projectId);
  return `${level ? TRUST_LEVELS[level].label : 'Custom'}${own ? '' : ' · Settings'}`;
};

export interface PlaceTargets { elsewhere: boolean; windows: Array<{ id: string; label: string; locked: boolean }>; /** Ticket 719: the project sits in a detached window. */ detached?: boolean }

/** ticket 165: the windows a project can move to (not this one), and whether it is open in another window now. */
export function placeTargets(s: Pick<IdxState, 'openByWindow' | 'windowLocks' | 'windowId' | 'projects'> & Partial<Pick<IdxState, 'windowDetached' | 'windowRole' | 'windowProjectIds'>>, projectId: string): PlaceTargets {
  const entries = Object.entries(s.openByWindow);
  const here = (s.windowProjectIds ?? []).includes(projectId) && s.windowRole === 'detached';
  const elsewhereDetached = entries.some(([w, ids]) => w !== s.windowId && ids.includes(projectId) && s.windowDetached?.[w] === true);
  return {
    elsewhere: entries.some(([w, ids]) => w !== s.windowId && ids.includes(projectId)),
    detached: here || elsewhereDetached,
    windows: entries.flatMap(([w, ids], i) => (w === s.windowId || ids.includes(projectId) ? [] : [{ id: w, label: windowLabel(ids, s.projects, i + 1), locked: s.windowLocks[w] === true }])),
  };
}

/**
 * ticket 113: THE menu of a place (a folder project, a sandbox project or a quick chat), the same entries in the same order on
 * every surface: the sidebar row (⋯ and right-click), the strip tab (⌄ and right-click), the Projects page, the project browser,
 * the menu bar's Project menu and ⌘K (both run rows of this list by id). The only differences between kinds are the noun, Move to a
 * project… (a sandbox's folder is the app's) and Discard (a sandbox goes to the Archive; a folder project is archived, its folder never
 * touched).
 *
 * ticket 639 (menus audit, ticket 635): the menu model. At most 12 rows: act (new chat, window), organise (pin, rename, terminal,
 * Open in ▸), Project settings ▸ (colour, new chats start with, new chats here, Grok, trust), More ▸ (rare rows), then the end group
 * (Close, Archive) last. A row that cannot work here is left out; one line per row (`menuModel`); red only for what cannot be undone
 * (nothing here: Close and Archive are undone from their notice and the Archive).
 */
export function placeMenu(p: Project, actions: Actions, o: PlaceMenuOptions): MenuEntry[] {
  const noun = placeNoun(p);
  const sandbox = isSandbox(p);
  const archived = actions.archivedCount(p.id);
  const windows = o.places?.windows ?? [];
  return menuModel([
    { kind: 'item', id: 'new-window', label: ACTION_COPY.openNewWindow, icon: AppWindow, keys: keysFor('palette.openNewWindow'), onSelect: () => void actions.openProjectWindow(p.id) },
    ...(o.places?.detached ? [{ kind: 'item' as const, id: 'reattach', label: WINDOW_PLACE.reattach, icon: ArrowRightToLine, description: WINDOW_PLACE.reattachDetail, onSelect: () => void actions.reattachProject(p.id) }] : []),
    ...(o.places?.elsewhere ? [{ kind: 'item' as const, id: 'bring-here', label: 'Bring here', description: 'Moves it into this window', icon: ArrowRightToLine, keys: keysFor('palette.bringHere'), onSelect: () => void actions.bringProjectHere(p.id) }] : []),
    ...(windows.length > 0 ? [{ kind: 'item' as const, id: 'move-to-window', label: PROJECT_MENU.moveToWindow, icon: ArrowRightFromLine, onSelect: () => undefined,
      submenu: windows.map((w): MenuEntry => ({ kind: 'item', id: `move-${w.id}`, label: `Move to ${w.label}`, icon: w.locked ? Lock : AppWindow, ...(w.locked ? { description: 'Locked: asks to unlock' } : {}),
        onSelect: () => void preload().moveProject(p.id, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })) }] : []),
    { kind: 'separator', id: 'sep-pin' },
    p.pinned
      ? { kind: 'item', id: 'unpin', label: PROJECT_MENU.unpin, icon: PinOff, onSelect: () => void actions.pinProject(p.id, false) }
      : { kind: 'item', id: 'pin', label: ACTION_COPY.pinProject, icon: Pin, description: isSandbox(p) && p.quick !== false ? 'Lists it under Projects' : 'Keeps it at the top of the sidebar and tabs', onSelect: () => void actions.pinProject(p.id, true) },
    ...(o.rename ? [{ kind: 'item' as const, id: 'rename', label: PROJECT_MENU.rename, icon: Pencil, onSelect: o.rename }] : []),
    { kind: 'item', id: 'terminal', label: 'Open terminal here', icon: SquareTerminal, onSelect: () => void actions.openTerminalIn(p.id) },
    // ticket 1504: finding a chat in this project is a menu row, not a hover icon that was clicked by mistake.
    { kind: 'item', id: 'find-chats', label: ALL_CHATS.copy.findInProject(projectLabel(p)), icon: Search, onSelect: () => actions.openAllChats(p.id) },
    ...o.openIn(p.path),
    { kind: 'separator', id: 'sep-settings' },
    { kind: 'item', id: 'project-settings', label: PROJECT_MENU.settings, icon: Settings2, onSelect: () => undefined, submenu: [
      colourEntry(p),
      startCliEntry(p),
      openModeEntry(p),
      ...grokStartEntry(p),
      { kind: 'item', id: 'setup-command', label: WORKTREE_TASK.copy.setupMenu, icon: SquareTerminal, onSelect: () => useSetupDialog.getState().open(p.id) },
      { kind: 'item', id: 'trust', label: `${TRUST.projectMenuLabel}…`, description: trustWord(p.id), icon: ShieldCheck, onSelect: () => useTrustDialog.getState().open(p.id) },
    ] },
    { kind: 'item', id: 'more-group', label: PROJECT_MENU.more, icon: Ellipsis, onSelect: () => undefined, submenu: [
      ...(sandbox ? [{ kind: 'item' as const, id: 'keep', label: GLOSSARY.moveToProject, description: 'Move its folder where you choose; chats come along', icon: FolderInput, onSelect: () => void actions.keepProject(p.id) }] : []),
      // ticket 598: everything the project has open in one list, and one step to put away its finished chats (both ask or list; neither deletes).
      { kind: 'item', id: 'open-now', label: CLOSE_MANY.copy.openNow, icon: ListChecks, onSelect: () => actions.openNow(p.id) },
      // ticket 236: only while Labs ▸ Background agents allows this project; the view reads the Claude CLI's own list and can stop one.
      ...(labs.allows(BG_AGENTS.labId, { projectId: p.id }) ? [{ kind: 'item' as const, id: 'agents-view', label: BG_AGENTS.copy.menu, icon: Bot, onSelect: () => useBgAgentsView.getState().open(p.id) }] : []),
      { kind: 'item', id: 'put-away-finished', label: CLOSE_MANY.copy.menuFinished, icon: Archive, onSelect: () => actions.putAwayFinished(p.id) },
      { kind: 'item', id: 'import-terminal', label: OUTSIDE_CHATS.copy.menuItem, icon: Import, onSelect: () => actions.openImport(p.id) },
      // ticket 174: archived chats are hidden, never deleted: the project's own menu says how many and where.
      { kind: 'item', id: 'archived-chats', label: `${GLOSSARY.archive} of this ${noun}${archived > 0 ? ` (${archived})` : ''}`, icon: ArchiveRestore,
        onSelect: () => actions.openArchive({ query: projectLabel(p) }) },
      // ticket 298: Move to top / up / down for the list this row sits in (the keys stay on the rows).
      ...(o.move && o.move.length > 0 ? [{ kind: 'item' as const, id: 'move-group', label: PROJECT_MENU.move, icon: ArrowUpDown, onSelect: () => undefined, submenu: o.move }] : []),
    ] },
    // ticket 415: Close is in the end group (never first, never next to Rename / Move), plain styling: it is undone by the notice's Undo.
    { kind: 'separator', id: 'sep-end' },
    ...(o.close ? [{ kind: 'item' as const, id: 'close', label: 'Close project', description: 'Leaves the sidebar and tabs; chats keep running', icon: X, onSelect: o.close }] : []),
    sandbox
      ? { kind: 'item', id: 'discard', label: 'Discard sandbox', description: 'Moves it to the Archive', icon: Trash2, onSelect: () => void actions.discardProject(p.id) }
      : { kind: 'item', id: 'archive', label: 'Archive project', description: 'Hide everywhere; the folder is kept', icon: Archive, onSelect: () => void actions.archiveProject(p.id) },
  ]);
}

/** ticket 639: every row of the menu with no submenu of its own, depth-first (the menu bar and ⌘K run a row by its id). */
export function leafRows(entries: readonly MenuEntry[]): Array<Extract<MenuEntry, { kind: 'item' }>> {
  return entries.flatMap((e) => (e.kind !== 'item' ? [] : e.submenu ? leafRows(e.submenu) : [e]));
}

/** ticket 639: the project rows ⌘K lists for the project in front (no settings choices, no inline rename; New chat has its own key there). */
const PALETTE_ROWS: ReadonlySet<string> = new Set(['new-window', 'reattach', 'bring-here', 'pin', 'unpin', 'terminal', 'keep', 'import-terminal', 'archived-chats', 'open-now', 'close', 'archive', 'discard']);
export function projectPaletteRows(p: Project, actions: Actions, places: PlaceTargets): Array<Extract<MenuEntry, { kind: 'item' }>> {
  return leafRows(placeMenu(p, actions, { openIn: () => [], places, close: () => actions.closeProject(p.id) })).filter((e) => PALETTE_ROWS.has(e.id));
}

/**
 * ticket 639: the menu bar's Project menu runs a row of the project in front by id (Pin toggles Pin / Unpin, Archive is Discard for a
 * sandbox). False when there is no such row for it (no project in front, or the row cannot work for it now).
 */
export function runProjectRow(p: Project | undefined, id: string, actions: Actions, places: PlaceTargets): boolean {
  if (!p) return false;
  const alias: Record<string, string> = { pin: 'unpin', archive: 'discard' };
  const rows = leafRows(placeMenu(p, actions, { openIn: () => [], places, close: () => actions.closeProject(p.id) }));
  const row = rows.find((e) => e.id === id) ?? rows.find((e) => e.id === alias[id]);
  if (!row) return false;
  row.onSelect();
  return true;
}

/** ticket 115 / 293 (moved here from the chat menu by ticket 639): how new Claude chats open in this project. */
function openModeEntry(p: Project): MenuEntry {
  const prefs = usePrefs.getState();
  const own = prefs.chatSurfaceByProject[p.id];
  const r = resolveSurface(prefs, p.id);
  return {
    kind: 'item', id: 'surface', label: OPEN_MODE.copy.menuSection, icon: SquareTerminal, description: OPEN_MODE.copy.effective(r.surface, r.source), onSelect: () => undefined, submenu: [
      ...OPEN_MODE.ids.map((v): MenuEntry => ({ kind: 'item', id: `surface-${v}`, label: OPEN_MODE.copy.always[v], checked: own === v, onSelect: () => setProjectSurface(p.id, v) })),
      { kind: 'item', id: 'surface-follow', label: OPEN_MODE.copy.followSettings, checked: own === undefined, description: `Settings: ${OPEN_MODE.labels[prefs.chatSurface]}`, onSelect: () => setProjectSurface(p.id, null) },
    ],
  };
}

/** ticket 471 (D4): "New chats start with…" for this project: Follow Settings, or one CLI. */
function startCliEntry(p: Project): MenuEntry {
  const prefs = usePrefs.getState();
  const own = prefs.newChatCliByProject[p.id];
  const settings = prefs.newChatCli === NEW_CHAT_CLI.default ? NEW_CHAT_CLI.lastLabel : AGENT_CHOICE_LABEL[prefs.newChatCli as keyof typeof AGENT_CHOICE_LABEL];
  return {
    kind: 'item', id: 'start-cli', label: NEW_CHAT_CLI.menuLabel, description: own ? AGENT_CHOICE_LABEL[own] : `${settings} · ${NEW_CHAT_CLI.settingsWord}`, onSelect: () => undefined,
    submenu: [
      { kind: 'label', id: 'start-cli-hint', label: NEW_CHAT_CLI.projectHint },
      { kind: 'item', id: 'start-cli-follow', label: NEW_CHAT_CLI.followSettings, description: settings, checked: own === undefined, onSelect: () => setProjectStartCli(p.id, null) },
      ...(Object.keys(AGENT_CHOICE_LABEL) as Array<keyof typeof AGENT_CHOICE_LABEL>).filter((cli) => cli !== 'acp').map((cli): MenuEntry => ({ kind: 'item', id: `start-cli-${cli}`, label: AGENT_CHOICE_LABEL[cli], checked: own === cli, onSelect: () => setProjectStartCli(p.id, cli) })),
    ],
  };
}

/**
 * ticket 499: "New Grok chats use…": pin a model and an effort for this project, or follow Settings. The lists are the models Grok last
 * reported in this window. ticket 639: Model ▸ and Effort ▸ each have their own Follow Settings (one list showed it twice), and the
 * row is left out until Grok has listed its models (before that nothing can be picked; Settings ▸ Grok says why).
 */
function grokStartEntry(p: Project): MenuEntry[] {
  const prefs = usePrefs.getState();
  const pin = prefs.grokStartByProject[p.id];
  const models = knownGrokModels();
  if (models.length === 0) return [];
  const settings = prefs.grokStart;
  const nameOf = (id: string | null | undefined) => (id ? models.find((m) => m.value === id)?.displayName ?? id : GROK_START.cliDefault);
  const levels = grokEffortChoices(models, pin?.model ?? settings.model);
  const description = pin ? [nameOf(pin.model), pin.effort ?? ''].filter(Boolean).join(' · ') : `${GROK_START.settingsWord}`;
  return [{
    kind: 'item', id: 'grok-start', label: GROK_START.menuLabel, description, onSelect: () => undefined,
    submenu: [
      { kind: 'label', id: 'grok-start-hint', label: GROK_START.projectHint },
      { kind: 'item', id: 'grok-start-model', label: GROK_START.modelSub, description: pin?.model ? nameOf(pin.model) : `${GROK_START.followSettings}: ${nameOf(settings.model)}`, onSelect: () => undefined, submenu: [
        { kind: 'item', id: 'grok-start-model-follow', label: GROK_START.followSettings, description: nameOf(settings.model), checked: pin?.model === undefined, onSelect: () => setProjectGrokPin(p.id, { model: null }) },
        ...models.map((m): MenuEntry => ({ kind: 'item', id: `grok-start-model-${m.value}`, label: m.displayName, checked: pin?.model === m.value, onSelect: () => setProjectGrokPin(p.id, { model: m.value }) })),
      ] },
      ...(levels.length > 0 ? [{ kind: 'item' as const, id: 'grok-start-effort', label: GROK_START.effortSub, description: pin?.effort ?? `${GROK_START.followSettings}: ${settings.effort ?? GROK_START.cliDefault}`, onSelect: () => undefined, submenu: [
        { kind: 'item' as const, id: 'grok-start-effort-follow', label: GROK_START.followSettings, description: settings.effort ?? GROK_START.cliDefault, checked: pin?.effort === undefined, onSelect: () => setProjectGrokPin(p.id, { effort: null }) },
        ...levels.map((l): MenuEntry => ({ kind: 'item', id: `grok-start-effort-${l.id}`, label: l.label, checked: pin?.effort === l.id, onSelect: () => setProjectGrokPin(p.id, { effort: l.id }) })),
      ] }] : []),
    ],
  }];
}

/** ticket 379 / ticket 424: "Project colour" with Default (no colour, the calm shared folder colour) and the seven optional colours. */
function colourEntry(p: Project): MenuEntry {
  const current = chosenSlot(usePrefs.getState().accentByProject[p.id]);
  const names = PROJECT_ACCENT.names;
  return {
    kind: 'item', id: 'colour', label: `${PROJECT_ACCENT.copy.label}…`, description: current === null ? PROJECT_ACCENT.copy.none : names[current - 1] ?? PROJECT_ACCENT.copy.none,
    ...(current === null ? {} : { icon: swatchIcon(current) }), onSelect: () => undefined,
    submenu: [
      { kind: 'label', id: 'colour-hint', label: PROJECT_ACCENT.copy.menuHint },
      { kind: 'item', id: 'colour-auto', label: PROJECT_ACCENT.copy.none, description: PROJECT_ACCENT.copy.noneHint, checked: current === null, onSelect: () => setProjectAccent(p.id, null) },
      ...names.map((name, i): MenuEntry => ({ kind: 'item', id: `colour-${i + 1}`, label: name, icon: swatchIcon(i + 1), checked: current === i + 1, onSelect: () => setProjectAccent(p.id, i + 1) })),
    ],
  };
}
