import { useEffect, useRef, useState } from 'react';
import { CHAT_LINKS } from '#config';
import { Copy, FileText, FolderOpen } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { useEditor } from '../lib/editor';
import { useActions, useClient } from '../store/context';
import { fileOpenTarget, resolveMentioned } from '../chat/links';
import { fileExists } from '../chat/ChatLinks';
import type { FileLinkDeps, TerminalCtx } from '../terminal/file-links';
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

export function TerminalLinkMenu() {
  const [at, setAt] = useState<{ url: string; x: number; y: number } | null>(null);
  const [fileAt, setFileAt] = useState<{ abs: string; ctx: TerminalCtx | undefined; line?: number | undefined; x: number; y: number } | null>(null);
  useEffect(() => {
    const onContext = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      if (hoveredFile && target?.closest('.xterm')) {
        e.preventDefault();
        e.stopPropagation();
        setFileAt({ ...hoveredFile, x: e.clientX, y: e.clientY });
        return;
      }
      if (!hovered || !target?.closest('.xterm')) return;
      e.preventDefault();
      e.stopPropagation();
      setAt({ url: hovered, x: e.clientX, y: e.clientY });
    };
    document.addEventListener('contextmenu', onContext, true);
    return () => document.removeEventListener('contextmenu', onContext, true);
  }, []);
  return (
    <>
      {at ? <TerminalLinkMenuAt url={at.url} x={at.x} y={at.y} onClose={() => setAt(null)} /> : null}
      {fileAt ? <TerminalFileMenuAt {...fileAt} onClose={() => setFileAt(null)} /> : null}
    </>
  );
}

function TerminalFileMenuAt({ abs, ctx, line, x, y, onClose }: { abs: string; ctx: TerminalCtx | undefined; line?: number | undefined; x: number; y: number; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const editor = useEditor();
  const entries: MenuEntry[] = [
    ...(ctx ? [{ kind: 'item' as const, id: 'open', label: CHAT_LINKS.openInPanel, icon: FileText, onSelect: () => openTerminalFile(ctx, abs, line) }] : []),
    { kind: 'item', id: 'editor', label: `Open in ${editor.label}`, icon: FileText, onSelect: () => editor.open(abs) },
    { kind: 'item', id: 'copy', label: CHAT_LINKS.copyPath, icon: Copy, onSelect: () => { void copyText(abs, 'Path'); } },
    { kind: 'item', id: 'reveal', label: CHAT_LINKS.revealInFinder, icon: FolderOpen, onSelect: () => { void preload().revealInFinder(abs); } },
  ];
  return (
    <>
      <span ref={anchor} aria-hidden data-terminal-link-anchor style={{ position: 'fixed', left: x, top: y, width: 1, height: 1 }} />
      <DropdownMenu label={abs} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) onClose(); }} />
    </>
  );
}

function TerminalLinkMenuAt({ url, x, y, onClose }: { url: string; x: number; y: number; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const entries = useLinkMenuEntries(url, undefined);
  return (
    <>
      <span ref={anchor} aria-hidden data-terminal-link-anchor style={{ position: 'fixed', left: x, top: y, width: 1, height: 1 }} />
      <DropdownMenu label={redactUrl(url)} entries={entries} anchorRef={anchor} open onOpenChange={(o) => { if (!o) onClose(); }} />
    </>
  );
}
