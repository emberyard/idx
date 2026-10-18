import { useEffect, useRef, useState } from 'react';
import { CHAT_LINKS, keysFor, TERMINAL_MENU } from '#config';
import { ClipboardPaste, Copy, Eraser, FileText, FolderOpen, MousePointer2, Rows3, Search } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { useEditor } from '../lib/editor';
import { useActions, useClient } from '../store/context';
import { fileOpenTarget, resolveMentioned } from '../chat/links';
import { fileExists } from '../chat/ChatLinks';
import type { FileLinkDeps, TerminalCtx } from '../terminal/file-links';
import { copyTerminalOutput, openTerminalFind, terminalCopyEntries, useOptionalTerminalRegistry } from '../terminal';
import { DropdownMenu, type MenuEntry } from '../ui';
import { redactUrl } from './classify';
import { useLinkMenuEntries } from './LinkParts';
import { openLink } from './openLink';

/*
 * ticket 294: links in terminals. xterm draws them on a canvas, so there is no element to hang a menu on: the terminal
 * registry reports the link under the pointer, and a right-click on a terminal while one is under it opens the same
 * menu every other link has. A plain click follows the setting, ⌘-click the other way.
 */

let hovered: string | null = null;
export const setHoveredTerminalLink = (url: string | null): void => { hovered = url; };

/** ticket 317: the file under the pointer in a terminal (for the right-click menu), and the host that opens files. */
let hoveredFile: { abs: string; ctx: TerminalCtx | undefined; line?: number | undefined } | null = null;
let fileHost: { client: ReturnType<typeof useClient>; actions: ReturnType<typeof useActions> } | null = null;

/** ticket 317: file paths in terminal output are links, checked and opened the way chat file links are (Files panel; HTML and files outside the project in the Browser panel). */
export const terminalFileLinks: Omit<FileLinkDeps, 'ctx'> = {
  resolve: (ctx, path) => resolveMentioned(ctx.cwd, path),
  exists: (ctx, abs) => (fileHost ? fileExists(fileHost.client, ctx.cwd, abs) : Promise.resolve(false)),
  open: (ctx, abs, line) => openTerminalFile(ctx, abs, line),
  hover: (h) => { hoveredFile = h ? { abs: h.abs, ctx: h.ctx, line: h.line } : null; },
};
export function openTerminalFile(ctx: TerminalCtx, abs: string, line?: number): void {
  if (!fileHost) return;
  const t = fileOpenTarget(ctx.cwd, abs);
  if (t.kind === 'files') fileHost.actions.openFileInPanel(ctx.projectId, t.rel, line);
  else fileHost.actions.openUrlInPanel(ctx.projectId, t.url);
}
/** Mounted once inside the store provider: gives the terminal's file links the store and the host. */
export function TerminalFileLinkHost() {
  const client = useClient();
  const actions = useActions();
  useEffect(() => { fileHost = { client, actions }; return () => { fileHost = null; }; }, [client, actions]);
  return null;
}

/** What the terminal registry calls when a link is clicked. */
export const openTerminalLink = (url: string, otherWay: boolean): void => openLink(url, { how: otherWay ? 'other' : 'setting' });

/** ticket 323: where the right-click landed: which terminal, and the link under the pointer (web address or file) if any. */
interface MenuAt { x: number; y: number; id: string | null; url: string | null; file: { abs: string; ctx: TerminalCtx | undefined; line?: number | undefined } | null }

/**
 * ticket 323 (with ticket 294): the right-click menu of a terminal. A link under the pointer comes first (its own entries: both
 * ways to open, Copy path, Reveal...), then Copy, Paste, Select all, Find, Clear and Copy output.
 */
export function TerminalLinkMenu() {
  const [at, setAt] = useState<MenuAt | null>(null);
  useEffect(() => {
    const onContext = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest('.xterm')) return;
      e.preventDefault();
      e.stopPropagation();
      setAt({ x: e.clientX, y: e.clientY, id: target.closest<HTMLElement>('[data-terminal-id]')?.dataset.terminalId ?? null, url: hovered, file: hoveredFile });
    };
    document.addEventListener('contextmenu', onContext, true);
    return () => document.removeEventListener('contextmenu', onContext, true);
  }, []);
  return at ? <TerminalMenuAt {...at} onClose={() => setAt(null)} /> : null;
}

function TerminalMenuAt({ x, y, id, url, file, onClose }: MenuAt & { onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const registry = useOptionalTerminalRegistry();
  const editor = useEditor();
  const linkEntries = useLinkMenuEntries(url ?? '', undefined);
  const C = TERMINAL_MENU;
  const entries: MenuEntry[] = [];
  if (url) entries.push(...linkEntries, { kind: 'separator', id: 'sep-link' });
  else if (file) {
    const ctx = file.ctx;
    entries.push(
      ...(ctx ? [{ kind: 'item' as const, id: 'open', label: CHAT_LINKS.openInPanel, icon: FileText, onSelect: () => openTerminalFile(ctx, file.abs, file.line) }] : []),
      { kind: 'item', id: 'editor', label: `Open in ${editor.label}`, icon: FileText, onSelect: () => editor.open(file.abs) },
      { kind: 'item', id: 'copy-path', label: CHAT_LINKS.copyPath, icon: Copy, onSelect: () => { void copyText(file.abs, 'Path'); } },
      { kind: 'item', id: 'reveal', label: CHAT_LINKS.revealInFinder, icon: FolderOpen, onSelect: () => { void preload().revealInFinder(file.abs); } },
      { kind: 'separator', id: 'sep-file' },
    );
  }
  if (registry && id) {
    const hasSel = registry.hasSelection(id);
    entries.push(
      { kind: 'item', id: 'copy', label: C.copy, icon: Copy, keys: C.copyKeys, disabled: !hasSel, onSelect: () => { void copyTerminalOutput(registry, id, { kind: 'selection' }); } },
      { kind: 'item', id: 'paste', label: C.paste, icon: ClipboardPaste, keys: C.pasteKeys, onSelect: () => { void navigator.clipboard.readText().then((t) => { if (t !== '') registry.paste(id, t); }, () => {}); } },
      { kind: 'item', id: 'select-all', label: C.selectAll, icon: MousePointer2, keys: C.selectAllKeys, onSelect: () => { registry.selectAll(id); } },
      { kind: 'separator', id: 'sep-edit' },
      { kind: 'item', id: 'find', label: C.find, icon: Search, keys: keysFor('terminal.find'), onSelect: () => { openTerminalFind(id); } },
      { kind: 'item', id: 'clear', label: C.clear, icon: Eraser, keys: keysFor('terminal.clear'), onSelect: () => { registry.clear(id); registry.focus(id); } },
      { kind: 'item', id: 'copy-output', label: C.copyOutput, icon: Rows3, onSelect: () => undefined, submenu: terminalCopyEntries(registry, id) },
    );
  }
  return (
    <>
      <span ref={anchor} aria-hidden data-terminal-link-anchor style={{ position: 'fixed', left: x, top: y, width: 1, height: 1 }} />
      <DropdownMenu label={url ? redactUrl(url) : file ? file.abs : C.label} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) onClose(); }} />
    </>
  );
}
