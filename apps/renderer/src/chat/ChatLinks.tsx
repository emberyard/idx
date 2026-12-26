import { CHAT_LINKS, FILE_OPEN, RUN_SHELL } from '#config';
import { Copy, ExternalLink, FolderOpen, PanelRight } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdxStore } from '../store/context';
import { useOptionalTerminalRegistry } from '../terminal/TerminalRegistryContext';
import { sendToTerminal, type NotSent, type SentTo } from '../terminal/sendToTerminal';
import { DropdownMenu, type MenuEntry } from '../ui';
import { toast } from '../ui/Toast';
import { LinkWithBar, onLinkClick, onLinkKeyDown, useLinkMenuEntries, useWebLinkOther, useWebLinkBrowser } from '../links/LinkParts';
import { fileMenu, openFile, pathWithLine, splitTarget, type OpenOptions } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { foldMemory } from '../store/foldMemory';
import { filesFoldScope } from '../panel/filesFoldScope';
import { usePrefs } from '../theme/prefs';
import { registerLinks } from './activeLinks';
import { fileHref, insideProject, looksLikeFilePath, resolveMentioned } from './links';
import { lookupPath } from './pathLookup';
import { focusAsk, mayMoveFocus } from '../ui/focusPolicy';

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
  /**
   * ticket 1331: a folder a message names. A click shows it in the Files tab when it is in the chat's project (the tree opens down to it);
   * a folder anywhere else, and `outside` (⌘-click, the hover button, the menu), opens it in Finder. Returns where it went.
   */
  openFolder(abs: string, o?: { outside?: boolean }): 'files' | 'finder';
  /** ticket 1331: the right-click menu of a folder. */
  folderMenu(abs: string): MenuEntry[];
  /** ticket 1331: true when the Files pane can show this folder (it is in the chat's project). */
  showsFolder(abs: string): boolean;
  /** True when the file exists (inside the project), or is outside it and so cannot be checked (shape only). */
  exists(abs: string): Promise<boolean>;
  /** ticket 380: what is known about a file without reading it: whether it is there and its size (a file outside the project: shape only, no size). */
  info(abs: string): Promise<FileInfo>;
  /**
   * ticket 634: what a mentioned path really is: absolute, `~/…`, or relative to the chat's folder (or the tail of a path the same
   * message names in full). Null when no readable file or folder is there; the link then stays text.
   */
  resolve(raw: string, known?: readonly string[]): Promise<ResolvedPath | null>;
}
export interface ResolvedPath { abs: string; kind: 'file' | 'dir'; line?: number | undefined; col?: number | undefined }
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

/** ticket 634: the places a mentioned path may be, most likely first. */
export function pathCandidates(root: string, bare: string, known: readonly string[] = []): string[] {
  if (bare.startsWith('/')) return [resolveMentioned('/', bare)];
  if (bare === '~' || bare.startsWith('~/')) return [bare];
  const rel = bare.replace(/^(\.\/)+/, '').replace(/\/$/, '');
  const out = root ? [resolveMentioned(root, bare)] : [];
  // `skill-test-2/grok.html` when the same message gave `/…/design-bench/skill-test-2/grok.html` in full.
  if (rel && !rel.startsWith('../')) for (const k of known) if (k.endsWith(`/${rel}`) && !out.includes(k)) out.push(k);
  return out;
}

export async function resolvePath(client: HostClient, root: string, raw: string, known: readonly string[] = []): Promise<ResolvedPath | null> {
  const { abs: bare, line, col } = splitTarget(raw);
  const cands = pathCandidates(root, bare, known);
  const answers = await Promise.all(cands.map((c) => lookupPath(c)));
  const at = { ...(line !== undefined ? { line } : {}), ...(col !== undefined ? { col } : {}) };
  for (const [i, a] of answers.entries()) {
    if (a) return { abs: a.abs.replace(/\/+$/, '') || '/', kind: a.kind, ...at };
    if (a === undefined) {
      // This main cannot check: the old rule (a file inside the project that is listed; outside it, a plausible file shape).
      const c = cands[i]!;
      if (c.startsWith('~') || !looksLikeFilePath(c, true)) continue;
      if ((await fileInfo(client, root, c)).exists) return { abs: c, kind: 'file', ...at };
    }
  }
  return null;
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
      showTerminal: (terminalId: string) => { actions.showTerminal(projectId, terminalId); const asked = focusAsk(); window.setTimeout(() => { if (mayMoveFocus(asked)) registry.focus(terminalId); }, RUN_SHELL.focusDelayMs); },
    } : {}),
    openInPanel: (url) => actions.openUrlInPanel(projectId, url),
    openFile: (abs, o) => { openFile(deps, splitTarget(abs), o); },
    fileMenu: (abs, extra) => fileMenu(deps, splitTarget(abs), extra),
    openFolder: (abs, o) => openFolder(actions, projectId, root, abs, o?.outside === true),
    folderMenu: (abs) => pathLinkMenu(abs, insideProject(root, abs) !== null ? () => { openFolder(actions, projectId, root, abs, false); } : undefined, () => { openFolder(actions, projectId, root, abs, true); }),
    showsFolder: (abs) => insideProject(root, abs) !== null,
    exists: (abs) => fileExists(client, root, splitTarget(abs).abs),
    info: (abs) => fileInfo(client, root, abs),
    resolve: (raw, known) => resolvePath(client, root, raw, known),
  } : null), [actions, client, deps, projectId, root, registry, store]);
  useEffect(() => (projectId && value ? registerLinks(projectId, value) : undefined), [projectId, value]);
  return <ChatLinksContext.Provider value={value}>{children}</ChatLinksContext.Provider>;
}

/**
 * A link in message text, the same in your messages and the agent's, in prose, lists and tables: the calm link colour, no underline
 * at rest; hover adds the underline, pressed paints the pressed fill behind the words, keyboard focus is the 2 px ring. A long URL
 * breaks anywhere so it never runs past the column. ticket 1331: inline code inside a link takes the link colour too (a path in backticks
 * that is a link looked like any other code, so nothing said it could be clicked).
 */
export const MESSAGE_LINK = 'rounded-sm text-accent-text [&_code]:text-accent-text no-underline decoration-accent-text/60 underline-offset-2 [overflow-wrap:anywhere] transition-quick [box-decoration-break:clone] hover:underline active:bg-overlay-pressed focus-ring';
const LINK_CLASS = MESSAGE_LINK;
/** The context menu a link opens on right-click (Ctrl-click). */
function LinkMenu({ anchor, open, onOpenChange, entries, label }: {
  anchor: RefObject<HTMLElement | null>; open: boolean; onOpenChange: (o: boolean) => void; entries: MenuEntry[]; label: string;
}) {
  return <DropdownMenu label={label} entries={entries} anchorRef={anchor} open={open} onOpenChange={onOpenChange} />;
}

/**
 * A web link (ticket 294: the same two ways everywhere). Click / Enter: where Settings ▸ General ▸ Open links in says (the built-in
 * browser by default; sign-in pages go to the default browser). ⌘-click / ⌘↵: the other way. Right-click: both ways, "always for this
 * site", Copy link. Hover or keyboard focus: the link bar (ticket 1339) under its end: the full address, the other way, Copy.
 * ticket 1331: an address is shown exactly as written, never replaced by a short chip, so it can be read and copied; every link has
 * the one look (the link colour, an underline on hover).
 */
export function WebLink({ url, children }: { url: string; children: ReactNode; /** Kept for callers; an address is no longer shortened. */ smart?: boolean }) {
  const links = useChatLinks();
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  const openInPanel = links?.openInPanel;
  const entries = useLinkMenuEntries(url, openInPanel);
  const other = useWebLinkOther(url, openInPanel);
  const browser = useWebLinkBrowser(url, openInPanel, other);
  return (
    <>
      <LinkWithBar tip={url} other={other} extra={browser} hint={CHAT_LINKS.barHint} copy={{ label: CHAT_LINKS.copyLink, text: url, what: 'Link' }}>
        <a ref={ref} href={url} data-web-link className={LINK_CLASS} onClick={onLinkClick(url, openInPanel)} onKeyDown={onLinkKeyDown(url, openInPanel)}
          onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
          {children}
        </a>
      </LinkWithBar>
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={url} /> : null}
    </>
  );
}

/** ticket 634: full paths named anywhere in the message being rendered (a shorter mention of the same file resolves to it). */
export const KnownPathsContext = createContext<readonly string[]>([]);

/** ticket 634: resolve a mention once per (chat folder, text); null until known, then the path or 'none'. */
export function useResolvedPath(raw: string | null): ResolvedPath | null {
  const links = useChatLinks();
  const known = useContext(KnownPathsContext);
  const [got, setGot] = useState<{ raw: string; root: string; r: ResolvedPath | null } | null>(null);
  useEffect(() => {
    if (!links || !raw) return;
    let live = true;
    void links.resolve(raw, known).then((r) => { if (live) setGot({ raw, root: links.root, r }); }, () => {});
    return () => { live = false; };
  }, [links, raw, known]);
  return got && links && got.raw === raw && got.root === links.root ? got.r : null;
}

/** Every folder from the project's top down to `rel` ("a/b/c" -> a, a/b, a/b/c). */
const foldersDownTo = (rel: string): string[] => rel.split('/').filter(Boolean).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/**
 * ticket 1331: a folder a message names. In the chat's project: the Files tab comes to the front with the tree opened down to it. Anywhere
 * else the Files pane cannot show it (it lists the project's own tree only): a quiet note says why and offers Show in Finder (ticket 1569). `outside`
 * (⌘-click, the link bar, the menu) is Finder, asked for, so nothing is said.
 */
export function openFolder(actions: { showFolderInPanel(projectId: string, path: string): void }, projectId: string, root: string, abs: string, outside: boolean): 'files' | 'finder' {
  const rel = insideProject(root, abs);
  if (outside) {
    // ticket 1333: revealed in Finder, never opened with the OS: a "folder" can be an app bundle that macOS would launch.
    void preload().revealInFinder(abs);
    return 'finder';
  }
  if (rel === null) {
    // ticket 1569: a plain click never leaves the app. The note explains and Show in Finder is one click away.
    toast({ title: CHAT_LINKS.folderOutsideProject, description: CHAT_LINKS.folderOutsideProjectWhy, action: { label: CHAT_LINKS.revealInFinder, onClick: () => { void preload().revealInFinder(abs); } } });
    return 'finder';
  }
  // Opened here too, so the tree is already open down to the folder when the Files tab mounts.
  if (rel !== '') foldMemory.setMany(filesFoldScope(projectId), foldersDownTo(rel), true);
  actions.showFolderInPanel(projectId, rel);
  return 'files';
}

/**
 * ticket 1331: the right-click menu of a link to a file or folder, the same four names as a web link's: Open here, Open outside,
 * Copy path, Reveal in Finder. `here` is absent for a folder the Files pane cannot show (outside the project).
 * `withLine` is the link's `path:12` (or `path:12:5`) when it carries a line: Copy path:line follows Copy path, as in the shared file menu.
 */
export function pathLinkMenu(abs: string, here: (() => void) | undefined, outside: () => void, withLine?: string): MenuEntry[] {
  return [
    ...(here ? [{ kind: 'item' as const, id: 'link-open-here', label: CHAT_LINKS.openInPanel, icon: PanelRight, onSelect: here }] : []),
    { kind: 'item', id: 'link-open-outside', label: CHAT_LINKS.openInBrowser, icon: ExternalLink, onSelect: outside },
    { kind: 'separator', id: 'link-sep' },
    { kind: 'item', id: 'link-copy-path', label: CHAT_LINKS.copyPath, icon: Copy, onSelect: () => { void copyText(abs, 'Path'); } },
    ...(withLine !== undefined && withLine !== abs ? [{ kind: 'item' as const, id: 'link-copy-path-line', label: FILE_OPEN.copy.copyPathLine, icon: Copy, onSelect: () => { void copyText(withLine, 'Path'); } }] : []),
    { kind: 'item', id: 'link-reveal', label: CHAT_LINKS.revealInFinder, icon: FolderOpen, onSelect: () => { void preload().revealInFinder(abs); } },
  ];
}

/**
 * A file or folder Claude mentioned (tickets 152, 634). Shown as plain content until main says it is there; then a link.
 * Click: where Settings > Open files with says (in the app by default, at the line when the path has one); ⌘-click: the
 * other way; right-click: the same file menu as everywhere (ticket 365). A folder opens in Finder.
 */
export function FileLink({ path, children }: { path: string; verify?: boolean; allowSpaces?: boolean; children: ReactNode }) {
  const links = useChatLinks();
  const r = useResolvedPath(links ? path : null);
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  const primary = usePrefs((p) => p.fileOpen);
  if (!links || !r) return <>{children}</>;
  const target = pathWithLine(r);
  const dir = r.kind === 'dir';
  const open = (other: boolean, by: 'mouse' | 'keyboard') => {
    if (dir) links.openFolder(r.abs, { outside: other });
    else links.openFile(target, { other, by });
  };
  // The bar's button is the other way than a click: out of the app when a click opens it here (the default), and the reverse.
  const clickHere = dir ? links.showsFolder(r.abs) : primary === 'idx';
  const entries = dir
    ? pathLinkMenu(r.abs, links.showsFolder(r.abs) ? () => { links.openFolder(r.abs); } : undefined, () => { links.openFolder(r.abs, { outside: true }); })
    : pathLinkMenu(r.abs, () => { links.openFile(target, { way: 'idx' }); }, () => { links.openFile(target, { way: 'editor' }); }, target);
  const other = clickHere || !dir ? { label: clickHere ? CHAT_LINKS.openInBrowser : CHAT_LINKS.openInPanel, outside: clickHere, onOpen: () => open(true, 'mouse') } : null;
  return (
    <>
      <LinkWithBar tip={r.abs} other={other} copy={{ label: CHAT_LINKS.copyPath, text: r.abs, what: 'Path' }}>
      <a ref={ref} href={fileHref(r.abs)} data-file-link={r.abs} data-link-kind={r.kind} aria-description={r.abs} className={cn(LINK_CLASS, 'cursor-pointer')}
        onClick={(e) => { e.preventDefault(); open(e.metaKey, e.detail === 0 ? 'keyboard' : 'mouse'); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); open(true, 'keyboard'); } }}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
        {children}
      </a>
      </LinkWithBar>
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={r.abs} /> : null}
    </>
  );
}
