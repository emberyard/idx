import { FILE_OPEN, editorLabel, otherClickHint, revealInFolderLabel, type EditorChoice } from '#config';
import { AtSign, Code, Copy, ExternalLink, FolderOpen, FolderTree, PanelRight } from 'lucide-react';
import { create } from 'zustand';
import { fileOpenTarget, insideProject, isHtmlPath } from '../chat/links';
import { fileKindOf, isTextKind } from '../details/fileKinds';
import { showInDetails } from '../details/useDetails';
import { openPlaceNow } from './openPlace';
import { revealInTree } from './filesReveal';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { uiPlatform } from '../lib/format';
import { resolveEditor, useInstalledEditors } from '../lib/editor';
import type { Actions } from '../store/actions';
import { noteOpen } from '../store/frecency';
import { usePrefs } from '../theme/prefs';
import type { MenuEntry } from '../ui/DropdownMenu';

/*
 * ticket 365: THE way a file is opened. Every surface (chat path link, sent-file chip and picture, changed-files row, tool step,
 * terminal path, Files tree, diff header, Details actions) calls `openFile` / `fileMenu` here, so one gesture means one thing
 * everywhere (the model is FILE_OPEN in config.ts). Nothing in this file opens by itself: each call is a click or a key.
 */

/** A file with an optional 1-based line and column (`src/a.ts:12:5`). */
export interface FileTarget { abs: string; line?: number | undefined; col?: number | undefined }

/** `path:12:5` -> `{ abs: 'path', line: 12, col: 5 }`; a path without a suffix is returned as is. */
export function splitTarget(text: string): FileTarget {
  const m = FILE_OPEN.lineSuffix.exec(text);
  if (!m) return { abs: text };
  return { abs: text.slice(0, m.index), line: Number(m[1]), ...(m[2] !== undefined ? { col: Number(m[2]) } : {}) };
}
export const pathWithLine = (t: FileTarget): string => (t.line === undefined ? t.abs : `${t.abs}:${t.line}${t.col !== undefined ? `:${t.col}` : ''}`);

/** The line a Details file view should scroll to and mark (the newest request wins). */
export const useFileLine = create<{ at: { abs: string; line: number; nonce: number } | null; set(abs: string, line: number | undefined): void }>((set, get) => ({
  at: null,
  set: (abs, line) => set({ at: line === undefined ? null : { abs, line, nonce: (get().at?.nonce ?? 0) + 1 } }),
}));

export type FileWay = 'idx' | 'editor';
/** The way a click goes: the setting; `other` (⌘-click) is the opposite. */
export const wayFor = (primary: 'idx' | 'editor', other: boolean): FileWay => ((primary === 'idx') !== other ? 'idx' : 'editor');

/** What the opener needs to know about where it is; none of it is a hook, so a terminal can use it too. */
export interface FileOpenDeps {
  /** ticket 639: `mentionInComposer` adds Mention in chat to the file menu (every surface that has a message box). */
  actions: Pick<Actions, 'openPanel' | 'openFileInPanel' | 'openUrlInPanel'> & Partial<Pick<Actions, 'mentionInComposer'>>;
  /** The chat whose Details panel shows the file; null when there is none (a terminal in a project with no chat open). */
  chat: string | null;
  projectId: string | null;
  /** The project folder; relative paths and the "inside the project" test use it. */
  root: string;
  /** Ticket 1784: the menu is the Files tree's own, so it does not offer Reveal in Files. */
  inFiles?: boolean | undefined;
}
export interface OpenOptions {
  /** ⌘-click: the other way than the setting. */
  other?: boolean | undefined;
  /** Force one way (a menu row). */
  way?: FileWay | undefined;
  /** A key press is "asked for": the panel takes focus. A click leaves focus where it was. */
  by?: 'mouse' | 'keyboard' | undefined;
}

/** The editor a plain "Open in editor" uses, outside React. */
export function currentEditor(): { choice: EditorChoice; label: string } {
  useInstalledEditors.getState().load();
  const choice = resolveEditor(usePrefs.getState().editor, useInstalledEditors.getState().list);
  return { choice, label: editorLabel(choice) };
}

/**
 * Show a file here. The rule is OPEN_PLACE (ticket 523): a web page, and a text-like file Details cannot read (outside the project), open in the
 * Browser tab (ticket 510); every other file opens in its one place, Details (or the Files tab if the person pinned it there). The single
 * exception is stated in OPEN_PLACE: with no chat to hold it, Details is not available and the Files tab shows the file (same viewer).
 * `inDetails` forces Details (the "no longer there" fallback after the editor failed), where the calm note lives.
 */
export function openInApp(d: FileOpenDeps, t: FileTarget, by: 'mouse' | 'keyboard' = 'mouse', inDetails = false): void {
  useFileLine.getState().set(t.abs, t.line);
  const target = fileOpenTarget(d.root, t.abs);
  // Details itself shows a picture, PDF or video from anywhere on disk; only text-like files outside the project (and HTML) are a dead end there.
  // ticket 917: a markdown note outside the project opens in Details too, as a page (the desktop reads it); raw text in the Browser tab was not readable.
  const detailsCan = target.kind === 'files' || (!isHtmlPath(t.abs) && (!isTextKind(fileKindOf(t.abs)) || fileKindOf(t.abs) === 'markdown'));
  if (!inDetails && !detailsCan) {
    if (d.projectId) d.actions.openUrlInPanel(d.projectId, target.url, d.chat);
    return;
  }
  // Ticket 1784: whichever way it opens, the Files tree opens down to the file and marks its row (Files options > Reveal the open file).
  if (target.kind === 'files' && d.projectId && usePrefs.getState().filesAutoReveal) revealInTree(d.projectId, target.rel);
  const place = inDetails ? 'details' : openPlaceNow('file');
  // The Files tab reads only inside the project and needs a project; anything else is Details'.
  if (place === 'files' && d.projectId && target.kind === 'files') { d.actions.openFileInPanel(d.projectId, target.rel, t.line); return; }
  if (d.chat) { showInDetails(d.actions, d.chat, { kind: 'file', id: t.abs }, by); return; }
  // No chat: the Files tab for a project file; a picture or PDF from outside the project has no tab of its own, so the Browser shows it.
  if (!d.projectId) return;
  if (target.kind === 'files') d.actions.openFileInPanel(d.projectId, target.rel, t.line);
  else d.actions.openUrlInPanel(d.projectId, target.url, d.chat);
}

/** The editor (or macOS default app). If the system cannot open it (the file is gone), the file shows its calm "no longer there" state in the app instead; no error toast. */
export function openInEditor(d: FileOpenDeps, t: FileTarget, by: 'mouse' | 'keyboard' = 'mouse'): void {
  void preload().openInEditor(t.abs, currentEditor().choice).then((ok) => { if (!ok) openInApp(d, t, by, true); }, () => openInApp(d, t, by, true));
}

/** The one opener. A click: the setting's way; ⌘-click: the other. */
export function openFile(d: FileOpenDeps, t: FileTarget, o: OpenOptions = {}): FileWay {
  const way = o.way ?? wayFor(usePrefs.getState().fileOpen, !!o.other);
  noteOpen('file', t.abs, d.projectId); // ticket 539: a no-op unless Labs ▸ Frecency is on
  if (way === 'editor') openInEditor(d, t, o.by); else openInApp(d, t, o.by);
  return way;
}

/** Locate for a missing file: its folder in Finder (the nearest folder that exists is Finder's own business). */
export function locate(t: FileTarget): void {
  void preload().revealInFinder(t.abs);
}

/**
 * The right-click menu of a file, identical on every surface: Open in the app, Open in the editor (the click's way first), Reveal in Finder,
 * Copy path, and Copy path:line when there is a line, then Mention in chat. `extra` lets a surface add its own rows after these.
 * ticket 639 (menus audit C4): Mention in chat is on every surface (it was on the Files tree only); one line per row (the click hint is the
 * row's tooltip).
 */
export function fileMenu(d: FileOpenDeps, t: FileTarget, extra: MenuEntry[] = []): MenuEntry[] {
  const C = FILE_OPEN.copy;
  const editor = currentEditor();
  const primary = usePrefs.getState().fileOpen;
  const other = otherClickHint(uiPlatform());
  // Ticket 1784: Reveal in Files, for a file inside the project.
  const revealable = d.projectId && !d.inFiles ? insideProject(d.root, t.abs) : null;
  const app: MenuEntry = { kind: 'item', id: 'file-open-idx', label: C.openIn, icon: PanelRight, ...(primary === 'idx' ? { tooltip: 'Click' } : { tooltip: other }), onSelect: () => openFile(d, t, { way: 'idx' }) };
  const ed: MenuEntry = { kind: 'item', id: 'file-open-editor', label: C.openInEditor(editor.label), icon: Code, ...(primary === 'editor' ? { tooltip: 'Click' } : { tooltip: other }), onSelect: () => openFile(d, t, { way: 'editor' }) };
  return [
    ...(primary === 'idx' ? [app, ed] : [ed, app]),
    // ticket 634: the macOS default app for the file type, one row away when the editor setting is something else.
    ...(editor.choice !== 'default' ? [{ kind: 'item' as const, id: 'file-open-default', label: C.openWithDefault, icon: ExternalLink, onSelect: () => { void preload().openInEditor(t.abs, 'default'); } }] : []),
    { kind: 'separator', id: 'file-sep-reveal' },
    ...(revealable ? [{ kind: 'item' as const, id: 'file-reveal-files', label: C.revealInFiles, icon: FolderTree, onSelect: () => { d.actions.openPanel('files'); revealInTree(d.projectId!, revealable); } }] : []),
    { kind: 'item', id: 'file-reveal', label: revealInFolderLabel(uiPlatform()), icon: FolderOpen, onSelect: () => { void preload().revealInFinder(t.abs); } },
    { kind: 'item', id: 'file-copy-path', label: C.copyPath, icon: Copy, onSelect: () => { void copyText(t.abs, 'Path'); } },
    ...(t.line !== undefined ? [{ kind: 'item' as const, id: 'file-copy-path-line', label: C.copyPathLine, icon: Copy, onSelect: () => { void copyText(pathWithLine(t), 'Path'); } }] : []),
    ...(d.actions.mentionInComposer ? [{ kind: 'item' as const, id: 'file-mention', label: C.mention, icon: AtSign, onSelect: () => d.actions.mentionInComposer?.(`@${insideProject(d.root, t.abs) ?? t.abs}`) }] : []),
    ...(extra.length > 0 ? [{ kind: 'separator' as const, id: 'file-sep-extra' }, ...extra] : []),
  ];
}

/** True when `abs` is inside the project folder (so Details can read it). */
export const isInside = (root: string, abs: string): boolean => insideProject(root, abs) !== null;
