import { TRUST, TRUST_LEVELS, keysFor } from '#config';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, ArrowRightToLine, AppWindow, ExternalLink, FolderInput, Import, Lock, Pencil, Pin, PinOff, Plus, ShieldCheck, SquareTerminal, Trash2, X } from 'lucide-react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import type { Actions } from '../store/actions';
import { projectTrust } from '../store/modes';
import { isSandbox, projectLabel } from '../store/selectors';
import { useTrustDialog } from '../settings/TrustSettings';
import type { IdxState } from '../store/store';
import { windowLabel } from './windowLabel';
import type { MenuEntry } from '../ui';

/** ticket 113: what a place is called in its menus ("New chat in this sandbox"). A quick chat is a sandbox too. */
export const placeNoun = (p: Pick<Project, 'kind'> | undefined): 'project' | 'sandbox' => (isSandbox(p) ? 'sandbox' : 'project');

export interface PlaceMenuOptions {
  /** Starts an inline rename where the menu was opened. */
  rename(): void;
  /** The project's place in Pinned (shows Move up / Move down). */
  pin?: { first: boolean; last: boolean } | undefined;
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
    { kind: 'item', id: 'new-chat', label: `New chat in this ${noun}`, icon: Plus, keys: keysFor('session.new'), onSelect: () => void actions.newChatInProject(p.id) },
    { kind: 'item', id: 'new-window', label: 'Open in new window', icon: ExternalLink, keys: keysFor('palette.openNewWindow'), onSelect: () => void actions.openProjectWindow(p.id) },
    ...(o.places?.elsewhere ? [{ kind: 'item' as const, id: 'bring-here', label: 'Bring here', description: 'Moves it into this window', icon: ArrowRightToLine, keys: keysFor('palette.bringHere'), onSelect: () => void actions.bringProjectHere(p.id) }] : []),
    ...(o.places?.windows ?? []).map((w): MenuEntry => ({ kind: 'item', id: `move-${w.id}`, label: `Move to ${w.label}`, icon: w.locked ? Lock : AppWindow, ...(w.locked ? { description: 'Locked: asks to unlock' } : {}),
      onSelect: () => void preload().moveProject(p.id, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
    { kind: 'separator', id: 'sep-pin' },
    p.pinned
      ? { kind: 'item', id: 'unpin', label: 'Unpin', icon: PinOff, onSelect: () => void actions.pinProject(p.id, false) }
      : { kind: 'item', id: 'pin', label: 'Pin to top', icon: Pin, ...(isSandbox(p) && p.quick !== false ? { description: 'Lists it under Projects' } : {}), onSelect: () => void actions.pinProject(p.id, true) },
    ...(p.pinned && o.pin && !o.pin.first ? [{ kind: 'item' as const, id: 'pin-up', label: 'Move up', icon: ArrowUp, onSelect: () => void actions.movePinnedProject(p.id, -1) }] : []),
    ...(p.pinned && o.pin && !o.pin.last ? [{ kind: 'item' as const, id: 'pin-down', label: 'Move down', icon: ArrowDown, onSelect: () => void actions.movePinnedProject(p.id, 1) }] : []),
    { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, onSelect: o.rename },
    { kind: 'item', id: 'terminal', label: 'Open terminal here', icon: SquareTerminal, onSelect: () => void actions.openTerminalIn(p.id) },
    { kind: 'item', id: 'trust', label: `${TRUST.projectMenuLabel}…`, description: trustWord(p.id), icon: ShieldCheck, onSelect: () => useTrustDialog.getState().open(p.id) },
    { kind: 'item', id: 'import-terminal', label: 'Import from terminal…', icon: Import, onSelect: () => actions.openImport(p.id) },
    ...(sandbox ? [{ kind: 'item' as const, id: 'keep', label: 'Keep as project…', description: 'Move its folder where you choose; chats come along', icon: FolderInput, onSelect: () => void actions.keepProject(p.id) }] : []),
    { kind: 'separator', id: 'sep-open-in' },
    ...o.openIn(p.path),
    { kind: 'separator', id: 'sep-archive' },
    ...(o.close ? [{ kind: 'item' as const, id: 'close', label: 'Close', description: 'Chats keep running · ⌘⇧T reopens', icon: X, onSelect: o.close }] : []),
    sandbox
      ? { kind: 'item', id: 'discard', label: 'Discard sandbox', description: 'Moves it to the Archive', icon: Trash2, onSelect: () => void actions.discardProject(p.id) }
      : { kind: 'item', id: 'archive', label: 'Archive project', description: 'Hide everywhere; the folder is kept', icon: Archive, onSelect: () => void actions.archiveProject(p.id) },
    // ticket 174: archived chats are hidden, never deleted: the project's own menu says how many and where.
    { kind: 'item', id: 'archived-chats', label: `Archived chats in this ${noun}${actions.archivedCount(p.id) > 0 ? ` (${actions.archivedCount(p.id)})` : ''}`, icon: ArchiveRestore,
      onSelect: () => actions.openArchive({ query: projectLabel(p) }) },
  ];
}
