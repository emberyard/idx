import { CHAT_LINKS, RUN_SHELL } from '#config';
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdxStore } from '../store/context';
import { useOptionalTerminalRegistry } from '../terminal/TerminalRegistryContext';
import { sendToTerminal, type NotSent, type SentTo } from '../terminal/sendToTerminal';
import { DropdownMenu, type MenuEntry } from '../ui';
import { LinkHoverButtons, onLinkClick, onLinkKeyDown, useLinkMenuEntries } from '../links/LinkParts';
import { fileMenu, openFile, pathWithLine, splitTarget, type OpenOptions } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { registerLinks } from './activeLinks';
import { insideProject, looksLikeFilePath, resolveMentioned } from './links';

/*
 * tickets 151 / 152: links and file mentions in the transcript. The Transcript provides where they open (its project's
 * Browser and Files panels); Markdown rendered elsewhere (a file preview, tests) has no provider and keeps the plain
 * behaviour: web links open in the default browser and paths stay text.
 */

export interface ChatLinks {
  /** The chat's project (ticket 541: feedback on a shell block is kept per project and block). */
  projectId?: string | undefined;
  /** The chat's project folder; relative paths are relative to it (the CLI's cwd). */
  root: string;
  /** ticket 541: Run / Paste on a shell block: sends the text to a project terminal (absent where no terminals exist: no Run there). */
  sendToTerminal?: ((text: string, run: boolean) => Promise<SentTo | NotSent>) | undefined;
  /** ticket 541: brings that terminal to the front. */
  showTerminal?: ((terminalId: string) => void) | undefined;
  openInPanel(url: string): void;
  /** ticket 365: the one way a file opens (click: the setting; ⌘-click / `other`: the other way). A trailing `:12` or `:12:5` is the line. */
  openFile(abs: string, o?: OpenOptions): void;
  /** ticket 365: the right-click menu of a file, the same on every surface. */
  fileMenu(abs: string, extra?: MenuEntry[]): MenuEntry[];
  /** True when the file exists (inside the project), or is outside it and so cannot be checked (shape only). */
  exists(abs: string): Promise<boolean>;
  /** ticket 380: what is known about a file without reading it: whether it is there and its size (a file outside the project: shape only, no size). */
  info(abs: string): Promise<FileInfo>;
}
export interface FileInfo { exists: boolean; size?: number | undefined }
export const ChatLinksContext = createContext<ChatLinks | null>(null);
export const useChatLinks = (): ChatLinks | null => useContext(ChatLinksContext);

/** Folder listings for the exists check, per project folder + folder, reused for `CHAT_LINKS.existsCacheMs` (name -> size). */
const listings = new Map<string, { at: number; names: Promise<ReadonlyMap<string, number | undefined>> }>();
export function clearExistsCache(): void { listings.clear(); }

export function fileInfo(client: HostClient, root: string, abs: string, now = Date.now()): Promise<FileInfo> {
  const rel = insideProject(root, abs);
  if (rel === null) return Promise.resolve({ exists: abs.startsWith('/') });
  const cut = rel.lastIndexOf('/');
  const dir = cut < 0 ? '' : rel.slice(0, cut);
  const name = rel.slice(cut + 1);
  const key = `${root}\0${dir}`;
  let hit = listings.get(key);
  if (!hit || now - hit.at > CHAT_LINKS.existsCacheMs) {
    const names = client.call('files.tree', { root, dir, depth: 1 })
      .then((nodes) => new Map<string, number | undefined>(nodes.filter((n) => n.kind === 'file').map((n) => [n.name, n.size] as const)))
      .catch(() => new Map<string, number | undefined>());
    hit = { at: now, names };
    listings.set(key, hit);
  }
  return hit.names.then((m) => ({ exists: m.has(name), size: m.get(name) }));
}

export const fileExists = (client: HostClient, root: string, abs: string, now = Date.now()): Promise<boolean> => fileInfo(client, root, abs, now).then((i) => i.exists);

export function ChatLinksProvider({ projectId, root, children }: { projectId: string | null; root: string; children: ReactNode }) {
  const actions = useActions();
  const client = useClient();
  const deps = useFileDeps({ projectId, root });
  const store = useIdxStore();
  const registry = useOptionalTerminalRegistry();
  const value = useMemo<ChatLinks | null>(() => (projectId ? {
    projectId,
    root,
    ...(registry ? {
      sendToTerminal: (text: string, run: boolean) => sendToTerminal({ store, actions, registry, client }, text, run),
      showTerminal: (terminalId: string) => { actions.showTerminal(projectId, terminalId); window.setTimeout(() => registry.focus(terminalId), RUN_SHELL.focusDelayMs); },
    } : {}),
    openInPanel: (url) => actions.openUrlInPanel(projectId, url),
    openFile: (abs, o) => { openFile(deps, splitTarget(abs), o); },
    fileMenu: (abs, extra) => fileMenu(deps, splitTarget(abs), extra),
    exists: (abs) => fileExists(client, root, splitTarget(abs).abs),
    info: (abs) => fileInfo(client, root, abs),
  } : null), [actions, client, deps, projectId, root, registry, store]);
  useEffect(() => (projectId && value ? registerLinks(projectId, value) : undefined), [projectId, value]);
  return <ChatLinksContext.Provider value={value}>{children}</ChatLinksContext.Provider>;
}

const LINK_CLASS = 'text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground';

/** The context menu a link opens on right-click (Ctrl-click). */
function LinkMenu({ anchor, open, onOpenChange, entries, label }: {
  anchor: RefObject<HTMLElement | null>; open: boolean; onOpenChange: (o: boolean) => void; entries: MenuEntry[]; label: string;
}) {
  return <DropdownMenu label={label} entries={entries} anchorRef={anchor} open={open} onOpenChange={onOpenChange} />;
}

/**
 * A web link (ticket 294: the same two ways everywhere). Click / Enter: where Settings ▸ General ▸ Open links in says (the
 * project's Browser panel by default; sign-in pages go to the default browser). ⌘-click / ⌘↵: the other way.
 * Right-click: both ways, "always for this site", Copy link. Hover: open the other way, copy.
 */
export function WebLink({ url, children }: { url: string; children: ReactNode }) {
  const links = useChatLinks();
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  const openInPanel = links?.openInPanel;
  const entries = useLinkMenuEntries(url, openInPanel);
  return (
    <span className="group/link relative">
      <a ref={ref} href={url} data-web-link className={LINK_CLASS} onClick={onLinkClick(url, openInPanel)} onKeyDown={onLinkKeyDown(url, openInPanel)}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
        {children}
      </a>
      <LinkHoverButtons url={url} openInPanel={openInPanel} />
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={url} /> : null}
    </span>
  );
}

/**
 * A file Claude mentioned. Shown as plain content until it is known to be a file (`verify`: it must exist when it is
 * inside the project); then a link. Click: where Settings > Open files with says (Details by default, at the line when the path has
 * one); ⌘-click: the other way; right-click: the same file menu as everywhere (ticket 365).
 */
export function FileLink({ path, verify = true, allowSpaces = false, children }: { path: string; verify?: boolean; allowSpaces?: boolean; children: ReactNode }) {
  const links = useChatLinks();
  // ticket 365: `src/a.ts:12:5` links to the file at that line.
  const { abs: bare, line, col } = splitTarget(path);
  const abs = links && looksLikeFilePath(bare, allowSpaces) ? resolveMentioned(links.root, bare) : null;
  const [ok, setOk] = useState(abs !== null && !verify);
  useEffect(() => {
    if (!abs || !links || !verify) return;
    let live = true;
    void links.exists(abs).then((yes) => { if (live) setOk(yes); });
    return () => { live = false; };
  }, [abs, links, verify]);
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  if (!links || !abs || !ok) return <>{children}</>;
  const target = pathWithLine({ abs, line, col });
  const entries = links.fileMenu(target);
  return (
    <>
      <a ref={ref} href={`file://${abs}`} data-file-link={abs} title={abs} className={cn(LINK_CLASS, 'cursor-pointer')}
        onClick={(e) => { e.preventDefault(); links.openFile(target, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' }); }}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
        {children}
      </a>
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={abs} /> : null}
    </>
  );
}
