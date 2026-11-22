import { CHAT_LINKS, FILE_OPEN, RUN_SHELL } from '#config';
import { CircleDot, Copy, FolderOpen, FileCode, PanelRight, GitBranch, GitCommitHorizontal, GitPullRequest, Globe, type LucideIcon, Ticket, BookMarked } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdxStore } from '../store/context';
import { useOptionalTerminalRegistry } from '../terminal/TerminalRegistryContext';
import { sendToTerminal, type NotSent, type SentTo } from '../terminal/sendToTerminal';
import { DropdownMenu, Tooltip, type MenuEntry } from '../ui';
import { FileHoverButtons, LINK_TIP_GAP, LinkHoverButtons, onLinkClick, onLinkKeyDown, useLinkMenuEntries } from '../links/LinkParts';
import { redactUrl } from '../links/classify';
import { isRawAddress, smartLink, type SmartLinkKind } from '../links/smartLink';
import { currentEditor, fileMenu, openFile, pathWithLine, splitTarget, type OpenOptions } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { foldMemory } from '../store/foldMemory';
import { filesFoldScope } from '../panel/filesFoldScope';
import { usePrefs } from '../theme/prefs';
import { registerLinks } from './activeLinks';
import { fileHref, insideProject, looksLikeFilePath, resolveMentioned } from './links';
import { lookupPath } from './pathLookup';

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
      showTerminal: (terminalId: string) => { actions.showTerminal(projectId, terminalId); window.setTimeout(() => registry.focus(terminalId), RUN_SHELL.focusDelayMs); },
    } : {}),
    openInPanel: (url) => actions.openUrlInPanel(projectId, url),
    openFile: (abs, o) => { openFile(deps, splitTarget(abs), o); },
    fileMenu: (abs, extra) => fileMenu(deps, splitTarget(abs), extra),
    openFolder: (abs, o) => openFolder(actions, projectId, root, abs, o?.outside === true),
    folderMenu: (abs) => folderMenu(abs, insideProject(root, abs) !== null ? () => { openFolder(actions, projectId, root, abs, false); } : undefined),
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
/** v5: a smart link (a ticket, a pull request, a repo, a page named short) is a small inline chip: 14 px text on a 22 px line, radius sm, a faint fill, primary ink. Plain links stay accent text. */
/** A smart link is a small inline chip. The keyboard ring is drawn inside the chip so it does not paint onto the words beside it. */
const CHIP_LINK = 'type-ui inline-flex items-center rounded-sm bg-overlay-hover px-2 py-0.5 align-baseline text-foreground no-underline transition-quick hover:bg-overlay-pressed active:bg-overlay-pressed focus-ring-inset';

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
export function WebLink({ url, children, smart = false }: { url: string; children: ReactNode; /** In answers: a bare address shows short with its mark (GitHub, Jira, site › page). */ smart?: boolean }) {
  const links = useChatLinks();
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  const openInPanel = links?.openInPanel;
  const entries = useLinkMenuEntries(url, openInPanel);
  const text = smart ? textOf(children) : null;
  const s = useMemo(() => (text !== null ? smartLink(url) : null), [text, url]);
  // Only the link's own address (or a bare owner/repo#N) is replaced; words the agent chose stay, with the mark for GitHub and Jira.
  const short = s && text !== null && (isRawAddress(text, url) || (s.kind !== 'web' && /#\d+$/.test(text.trim())));
  const Mark = s ? SMART_MARK[s.kind] : null;
  const anchor = (
    <a ref={ref} href={url} data-web-link data-smart-link={s ? s.kind : undefined} className={Mark && (short || s!.kind !== 'web') ? CHIP_LINK : LINK_CLASS} onClick={onLinkClick(url, openInPanel)} onKeyDown={onLinkKeyDown(url, openInPanel)}
      onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
      {Mark && (short || s!.kind !== 'web') ? <Mark aria-hidden data-smart-mark className="mr-1.5 size-icon-sm shrink-0 text-subtle-foreground" /> : null}
      {short ? s!.label : children}
    </a>
  );
  return (
    <span className="group/link relative inline-block max-w-full align-baseline">{s && short ? <Tooltip label={`${s.title} \u00b7 ${redactUrl(url)}`} gap={LINK_TIP_GAP}>{anchor}</Tooltip> : anchor}<LinkHoverButtons url={url} openInPanel={openInPanel} />{menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={url} /> : null}</span>
  );
}

/** The mark before a smart link: what kind of thing it opens (no brand logos, no favicons fetched). */
const SMART_MARK: Record<SmartLinkKind, LucideIcon> = {
  pr: GitPullRequest, issue: CircleDot, commit: GitCommitHorizontal, branch: GitBranch, code: FileCode, repo: BookMarked, ticket: Ticket, web: Globe,
};

/** The plain text of a link's children when it is only text, else null. */
function textOf(children: ReactNode): string | null {
  if (typeof children === 'string') return children;
  if (Array.isArray(children) && children.every((c) => typeof c === 'string')) return children.join('');
  return null;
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
 * else the Files tab cannot show it (it lists the project's own tree only), so it opens in Finder, as `outside` always does.
 */
export function openFolder(actions: { showFolderInPanel(projectId: string, path: string): void }, projectId: string, root: string, abs: string, outside: boolean): 'files' | 'finder' {
  const rel = outside ? null : insideProject(root, abs);
  if (rel === null) { void preload().openInEditor(abs, 'default'); return 'finder'; }
  // Opened here too, so the tree is already open down to the folder when the Files tab mounts.
  if (rel !== '') foldMemory.setMany(filesFoldScope(projectId), foldersDownTo(rel), true);
  actions.showFolderInPanel(projectId, rel);
  return 'files';
}

/** ticket 634 / 1331: the menu of a folder: Show in Files (a folder of the project), Open in Finder, Copy path. */
export function folderMenu(abs: string, showInFiles?: () => void): MenuEntry[] {
  const C = FILE_OPEN.copy;
  return [
    ...(showInFiles ? [{ kind: 'item' as const, id: 'folder-files', label: C.showInFiles, icon: PanelRight, onSelect: showInFiles }] : []),
    { kind: 'item', id: 'folder-open', label: C.openFolder, icon: FolderOpen, onSelect: () => { void preload().openInEditor(abs, 'default'); } },
    { kind: 'item', id: 'file-copy-path', label: C.copyPath, icon: Copy, onSelect: () => { void copyText(abs, 'Path'); } },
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
  const entries = dir ? links.folderMenu(r.abs) : links.fileMenu(target);
  const open = (other: boolean, by: 'mouse' | 'keyboard') => {
    if (dir) links.openFolder(r.abs, { outside: other });
    else links.openFile(target, { other, by });
  };
  // What the other way than a click is, for the hover button: out of the app when a click opens it here.
  const outside = dir || primary === 'idx';
  const otherLabel = dir ? FILE_OPEN.copy.openFolder : primary === 'idx' ? FILE_OPEN.copy.openInEditor(currentEditor().label) : FILE_OPEN.copy.openIn;
  return (
    <span className="group/link relative inline-block max-w-full align-baseline">
      <Tooltip label={r.abs} gap={LINK_TIP_GAP}>
        <a ref={ref} href={fileHref(r.abs)} data-file-link={r.abs} data-link-kind={r.kind} aria-description={r.abs} className={cn(LINK_CLASS, 'cursor-pointer')}
          onClick={(e) => { e.preventDefault(); open(e.metaKey, e.detail === 0 ? 'keyboard' : 'mouse'); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && e.metaKey) { e.preventDefault(); e.stopPropagation(); open(true, 'keyboard'); } }}
          onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
          {children}
        </a>
      </Tooltip>
      <FileHoverButtons path={r.abs} otherLabel={otherLabel} outside={outside} onOther={() => open(true, 'mouse')} />
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={r.abs} /> : null}
    </span>
  );
}
