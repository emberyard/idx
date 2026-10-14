import { CHAT_LINKS } from '#config';
import { Copy, ExternalLink, FileText, FolderOpen, PanelRight } from 'lucide-react';
import { createContext, type MouseEvent, type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useActions, useClient } from '../store/context';
import { DropdownMenu, type MenuEntry, Tooltip } from '../ui';
import { fileOpenTarget, insideProject, looksLikeFilePath, resolveMentioned } from './links';

/*
 * tickets 151 / 152: links and file mentions in the transcript. The Transcript provides where they open (its project's
 * Browser and Files panels); Markdown rendered elsewhere (a file preview, tests) has no provider and keeps the plain
 * behaviour: web links open in the default browser and paths stay text.
 */

export interface ChatLinks {
  /** The chat's project folder; relative paths are relative to it (the CLI's cwd). */
  root: string;
  openInPanel(url: string): void;
  openFile(abs: string): void;
  /** True when the file exists (inside the project), or is outside it and so cannot be checked (shape only). */
  exists(abs: string): Promise<boolean>;
}
export const ChatLinksContext = createContext<ChatLinks | null>(null);
export const useChatLinks = (): ChatLinks | null => useContext(ChatLinksContext);

/** Folder listings for the exists check, per project folder + folder, reused for `CHAT_LINKS.existsCacheMs`. */
const listings = new Map<string, { at: number; names: Promise<ReadonlySet<string>> }>();
export function clearExistsCache(): void { listings.clear(); }

export function fileExists(client: HostClient, root: string, abs: string, now = Date.now()): Promise<boolean> {
  const rel = insideProject(root, abs);
  if (rel === null) return Promise.resolve(abs.startsWith('/'));
  const cut = rel.lastIndexOf('/');
  const dir = cut < 0 ? '' : rel.slice(0, cut);
  const name = rel.slice(cut + 1);
  const key = `${root}\0${dir}`;
  let hit = listings.get(key);
  if (!hit || now - hit.at > CHAT_LINKS.existsCacheMs) {
    const names = client.call('files.tree', { root, dir, depth: 1 })
      .then((nodes) => new Set(nodes.filter((n) => n.kind === 'file').map((n) => n.name)))
      .catch(() => new Set<string>());
    hit = { at: now, names };
    listings.set(key, hit);
  }
  return hit.names.then((s) => s.has(name));
}

export function ChatLinksProvider({ projectId, root, children }: { projectId: string | null; root: string; children: ReactNode }) {
  const actions = useActions();
  const client = useClient();
  const value = useMemo<ChatLinks | null>(() => (projectId ? {
    root,
    openInPanel: (url) => actions.openUrlInPanel(projectId, url),
    openFile(abs) {
      const t = fileOpenTarget(root, abs);
      if (t.kind === 'files') actions.openFileInPanel(projectId, t.rel);
      else actions.openUrlInPanel(projectId, t.url);
    },
    exists: (abs) => fileExists(client, root, abs),
  } : null), [actions, client, projectId, root]);
  return <ChatLinksContext.Provider value={value}>{children}</ChatLinksContext.Provider>;
}

const LINK_CLASS = 'text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground';

/** The context menu a link opens on right-click (Ctrl-click). */
function LinkMenu({ anchor, open, onOpenChange, entries, label }: {
  anchor: RefObject<HTMLElement | null>; open: boolean; onOpenChange: (o: boolean) => void; entries: MenuEntry[]; label: string;
}) {
  return <DropdownMenu label={label} entries={entries} anchorRef={anchor} open={open} onOpenChange={onOpenChange} />;
}

/** Hover affordance after a link: copy it without opening it. */
function CopyButton({ text, what, label }: { text: string; what: string; label: string }) {
  return (
    <Tooltip label={label} className="absolute left-full top-1/2 -translate-y-1/2 opacity-0 transition-quick focus-within:opacity-100 group-hover/link:opacity-100">
      <button type="button" aria-label={`${label}: ${text}`} data-copy-link onClick={(e) => { e.preventDefault(); e.stopPropagation(); void copyText(text, what); }}
        className="ml-0.5 rounded-sm bg-background p-0.5 text-muted-foreground hover:bg-hover hover:text-foreground">
        <Copy aria-hidden className="size-icon-sm" />
      </button>
    </Tooltip>
  );
}

/**
 * A web link. Click: the project's Browser panel (no panel here: the default browser). ⌘-click: the default browser.
 * Right-click: Open in panel / Open in browser / Copy link. Hover: a copy button.
 */
export function WebLink({ url, children }: { url: string; children: ReactNode }) {
  const links = useChatLinks();
  const ref = useRef<HTMLAnchorElement>(null);
  const [menu, setMenu] = useState(false);
  const external = () => { void preload().openExternal(url); };
  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    if (e.metaKey || !links) external();
    else links.openInPanel(url);
  };
  const entries: MenuEntry[] = [
    ...(links ? [{ kind: 'item' as const, id: 'panel', label: CHAT_LINKS.openInPanel, icon: PanelRight, onSelect: () => links.openInPanel(url) }] : []),
    { kind: 'item', id: 'browser', label: CHAT_LINKS.openInBrowser, icon: ExternalLink, onSelect: external },
    { kind: 'item', id: 'copy', label: CHAT_LINKS.copyLink, icon: Copy, onSelect: () => { void copyText(url, 'Link'); } },
  ];
  return (
    <span className="group/link relative">
      <a ref={ref} href={url} data-web-link className={LINK_CLASS} onClick={onClick}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
        {children}
      </a>
      <CopyButton text={url} what="Link" label={CHAT_LINKS.copyLink} />
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={url} /> : null}
    </span>
  );
}

/**
 * A file Claude mentioned. Shown as plain content until it is known to be a file (`verify`: it must exist when it is
 * inside the project); then a link that opens it in the Files viewer or, for HTML and files outside the project, the
 * Browser panel. Right-click: Open / Copy path / Reveal in Finder.
 */
export function FileLink({ path, verify = true, allowSpaces = false, children }: { path: string; verify?: boolean; allowSpaces?: boolean; children: ReactNode }) {
  const links = useChatLinks();
  const abs = links && looksLikeFilePath(path, allowSpaces) ? resolveMentioned(links.root, path) : null;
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
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'open', label: CHAT_LINKS.openFile, icon: FileText, onSelect: () => links.openFile(abs) },
    { kind: 'item', id: 'copy', label: CHAT_LINKS.copyPath, icon: Copy, onSelect: () => { void copyText(abs, 'Path'); } },
    { kind: 'item', id: 'reveal', label: CHAT_LINKS.revealInFinder, icon: FolderOpen, onSelect: () => { void preload().revealInFinder(abs); } },
  ];
  return (
    <>
      <a ref={ref} href={`file://${abs}`} data-file-link={abs} title={abs} className={cn(LINK_CLASS, 'cursor-pointer')}
        onClick={(e) => { e.preventDefault(); links.openFile(abs); }}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
        {children}
      </a>
      {menu ? <LinkMenu anchor={ref} open={menu} onOpenChange={setMenu} entries={entries} label={abs} /> : null}
    </>
  );
}
