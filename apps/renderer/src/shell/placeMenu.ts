import { ACTION_COPY, AGENT_CHOICE_LABEL, GLOSSARY, GROK_START, NEW_CHAT_CLI, PROJECT_ACCENT, TRUST, TRUST_LEVELS, SIDEBAR_NAV, keysFor } from '#config';
import { Archive, ArchiveRestore, ArrowRightToLine, AppWindow, ExternalLink, FolderInput, Import, Lock, Pencil, Pin, PinOff, Plus, ShieldCheck, SquareTerminal, Trash2, X } from 'lucide-react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import type { Actions } from '../store/actions';
import { projectTrust } from '../store/modes';
import { setProjectStartCli } from '../store/profiles';
import { grokEffortChoices, knownGrokModels, setProjectGrokPin } from '../store/grokStart';
import { isSandbox, projectLabel } from '../store/selectors';
import { useTrustDialog } from '../settings/TrustSettings';
import type { IdxState } from '../store/store';
import { windowLabel } from './windowLabel';
import type { MenuEntry } from '../ui';
import { chosenSlot, setProjectAccent } from '../lib/projectAccent';
import { usePrefs } from '../theme/prefs';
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

export interface PlaceTargets { elsewhere: boolean; windows: Array<{ id: string; label: string; locked: boolean }> }

/** ticket 165: the windows a project can move to (not this one), and whether it is open in another window now. */
export function placeTargets(s: Pick<IdxState, 'openByWindow' | 'windowLocks' | 'windowId' | 'projects'>, projectId: string): PlaceTargets {
  const entries = Object.entries(s.openByWindow);
  return {
    elsewhere: entries.some(([w, ids]) => w !== s.windowId && ids.includes(projectId)),
    windows: entries.flatMap(([w, ids], i) => (w === s.windowId || ids.includes(projectId) ? [] : [{ id: w, label: windowLabel(ids, s.projects, i + 1), locked: s.windowLocks[w] === true }])),
  };
}

/**
 * ticket 113: THE menu of a place (a folder project, a sandbox project or a quick chat), the same entries in the same order on
 * every surface: the sidebar row (⋯ and right-click), the strip tab (⌄ and right-click), Home and the project browser.
 * The only differences between kinds are the noun, Keep as project… (a sandbox's folder is the app's) and Discard (a sandbox
 * goes to the Archive; a folder project is archived, its folder never touched).
 */
export function placeMenu(p: Project, actions: Actions, o: PlaceMenuOptions): MenuEntry[] {
  const noun = placeNoun(p);
  const sandbox = isSandbox(p);
  return [
    { kind: 'item', id: 'new-chat', label: SIDEBAR_NAV.copy.newChatIn(noun), icon: Plus, onSelect: () => void actions.newChatInProject(p.id) },
    { kind: 'item', id: 'new-window', label: ACTION_COPY.openNewWindow, icon: ExternalLink, keys: keysFor('palette.openNewWindow'), onSelect: () => void actions.openProjectWindow(p.id) },
    ...(o.places?.elsewhere ? [{ kind: 'item' as const, id: 'bring-here', label: 'Bring here', description: 'Moves it into this window', icon: ArrowRightToLine, keys: keysFor('palette.bringHere'), onSelect: () => void actions.bringProjectHere(p.id) }] : []),
    ...(o.places?.windows ?? []).map((w): MenuEntry => ({ kind: 'item', id: `move-${w.id}`, label: `Move to ${w.label}`, icon: w.locked ? Lock : AppWindow, ...(w.locked ? { description: 'Locked: asks to unlock' } : {}),
      onSelect: () => void preload().moveProject(p.id, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
    { kind: 'separator', id: 'sep-pin' },
    p.pinned
      ? { kind: 'item', id: 'unpin', label: ACTION_COPY.unpin, icon: PinOff, onSelect: () => void actions.pinProject(p.id, false) }
      : { kind: 'item', id: 'pin', label: ACTION_COPY.pinProject, icon: Pin, ...(isSandbox(p) && p.quick !== false ? { description: 'Lists it under Projects' } : {}), onSelect: () => void actions.pinProject(p.id, true) },
    ...(o.move ?? []),
    ...(o.rename ? [{ kind: 'item' as const, id: 'rename', label: 'Rename…', icon: Pencil, onSelect: o.rename }] : []),
    colourEntry(p),
    startCliEntry(p),
    grokStartEntry(p),
    { kind: 'item', id: 'terminal', label: 'Open terminal here', icon: SquareTerminal, onSelect: () => void actions.openTerminalIn(p.id) },
    { kind: 'item', id: 'trust', label: `${TRUST.projectMenuLabel}…`, description: trustWord(p.id), icon: ShieldCheck, onSelect: () => useTrustDialog.getState().open(p.id) },
    { kind: 'item', id: 'import-terminal', label: 'Import from terminal…', icon: Import, onSelect: () => actions.openImport(p.id) },
    ...(sandbox ? [{ kind: 'item' as const, id: 'keep', label: GLOSSARY.moveToProject, description: 'Move its folder where you choose; chats come along', icon: FolderInput, onSelect: () => void actions.keepProject(p.id) }] : []),
    { kind: 'separator', id: 'sep-open-in' },
    ...o.openIn(p.path),
    { kind: 'separator', id: 'sep-archive' },
    sandbox
      ? { kind: 'item', id: 'discard', label: 'Discard sandbox', description: 'Moves it to the Archive', icon: Trash2, destructive: true, onSelect: () => void actions.discardProject(p.id) }
      : { kind: 'item', id: 'archive', label: 'Archive project', description: 'Hide everywhere; the folder is kept', icon: Archive, onSelect: () => void actions.archiveProject(p.id) },
    // ticket 174: archived chats are hidden, never deleted: the project's own menu says how many and where.
    { kind: 'item', id: 'archived-chats', label: `${GLOSSARY.archive} of this ${noun}${actions.archivedCount(p.id) > 0 ? ` (${actions.archivedCount(p.id)})` : ''}`, icon: ArchiveRestore,
      onSelect: () => actions.openArchive({ query: projectLabel(p) }) },
    // ticket 415: Close is its own group at the end (never first, never next to Rename / Move), plain styling: it is undone by the notice's Undo.
    ...(o.close ? [{ kind: 'separator' as const, id: 'sep-close' }, { kind: 'item' as const, id: 'close', label: 'Close project', description: 'Leaves the sidebar and tabs; chats keep running', icon: X, onSelect: o.close }] : []),
  ];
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
      ...(Object.keys(AGENT_CHOICE_LABEL) as Array<keyof typeof AGENT_CHOICE_LABEL>).map((cli): MenuEntry => ({ kind: 'item', id: `start-cli-${cli}`, label: AGENT_CHOICE_LABEL[cli], checked: own === cli, onSelect: () => setProjectStartCli(p.id, cli) })),
    ],
  };
}

/**
 * ticket 499: "New Grok chats use…": pin a model and an effort for this project, or follow Settings. The lists are the models Grok last
 * reported in this window; before it has run there is nothing to pick, and the row says so.
 */
function grokStartEntry(p: Project): MenuEntry {
  const prefs = usePrefs.getState();
  const pin = prefs.grokStartByProject[p.id];
  const models = knownGrokModels();
  const settings = prefs.grokStart;
  const nameOf = (id: string | null | undefined) => (id ? models.find((m) => m.value === id)?.displayName ?? id : GROK_START.cliDefault);
  const levels = grokEffortChoices(models, pin?.model ?? settings.model);
  const description = pin ? [nameOf(pin.model), pin.effort ?? ''].filter(Boolean).join(' · ') : `${GROK_START.settingsWord}`;
  return {
    kind: 'item', id: 'grok-start', label: GROK_START.menuLabel, description, onSelect: () => undefined,
    submenu: models.length === 0 ? [{ kind: 'label', id: 'grok-start-none', label: GROK_START.notListed }] : [
      { kind: 'label', id: 'grok-start-hint', label: GROK_START.projectHint },
      { kind: 'label', id: 'grok-start-model-head', label: GROK_START.modelSub },
      { kind: 'item', id: 'grok-start-model-follow', label: GROK_START.followSettings, description: nameOf(settings.model), checked: pin?.model === undefined, onSelect: () => setProjectGrokPin(p.id, { model: null }) },
      ...models.map((m): MenuEntry => ({ kind: 'item', id: `grok-start-model-${m.value}`, label: m.displayName, checked: pin?.model === m.value, onSelect: () => setProjectGrokPin(p.id, { model: m.value }) })),
      { kind: 'separator', id: 'grok-start-sep' },
      { kind: 'label', id: 'grok-start-effort-head', label: GROK_START.effortSub },
      { kind: 'item', id: 'grok-start-effort-follow', label: GROK_START.followSettings, description: settings.effort ?? GROK_START.cliDefault, checked: pin?.effort === undefined, onSelect: () => setProjectGrokPin(p.id, { effort: null }) },
      ...levels.map((l): MenuEntry => ({ kind: 'item', id: `grok-start-effort-${l.id}`, label: l.label, checked: pin?.effort === l.id, onSelect: () => setProjectGrokPin(p.id, { effort: l.id }) })),
    ],
  };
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
