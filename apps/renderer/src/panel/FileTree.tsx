import { filesFoldScope } from './filesFoldScope';
import { FILE_ERRORS, FILES_GIT, FILES_PANEL, PANES, type GitFileState } from '#config';
import { withTimeout } from '../lib/withTimeout';
import { Link2 } from 'lucide-react';
import { createContext, type KeyboardEvent, useContext, useEffect, useRef, useState } from 'react';
import type { FileList, FileNode } from '../host/rpc';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, FileIcon, FoldChevron, FoldScopeContext, MiddleText, Skeleton, Tooltip, useFold } from '../ui';

/** A folder still loading after FILES_PANEL.slowLoadAfterMs says what it is doing (a huge folder can take seconds); never a silent skeleton. */
export function SlowLoadNote({ className }: { className?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), FILES_PANEL.slowLoadAfterMs); return () => clearTimeout(t); }, []);
  return slow ? <p role="status" className={cn('text-xs text-muted-foreground', className)}>{FILES_PANEL.copy.slowLoad}</p> : null;
}

/**
 * The rows of one folder, drawn FILES_PANEL.rowChunk at a time (a folder can hold thousands: drawing them all froze the panel), with
 * "Show N more" for the rest and a calm line when the host stopped listing short (entry cap or time box).
 */
function Rows({ list: all, depth, render }: { list: FileList; depth: number; render: (n: FileNode) => React.ReactNode }) {
  const [shown, setShown] = useState<number>(FILES_PANEL.rowChunk);
  // Ticket 1782: ignored entries are in the listing; the Files menu switch decides whether they are drawn (dimmed) or left out.
  const showIgnored = useContext(ShowIgnored);
  const list = (showIgnored ? all : Object.assign(all.filter((n) => !n.ignored), { truncated: all.truncated })) as FileList;
  const pad = { paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + depth * 3})` };
  const left = list.length - shown;
  return (
    <>
      {list.slice(0, shown).map(render)}
      {left > 0 ? (
        <li role="none"><Button variant="quiet" size="sm" tabIndex={-1} data-show-more style={pad} className="w-full justify-start"
          onClick={(e) => {
            const btn = e.currentTarget;
            const tree = btn.closest('[role="tree"]');
            const before = tree ? tree.querySelectorAll('[role="treeitem"]').length : 0;
            setShown((n) => n + FILES_PANEL.rowChunk);
            queueMicrotask(() => {
              if (btn.isConnected) { btn.focus(); return; }
              const rows = tree ? [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')] : [];
              (rows[before] ?? rows.at(-1))?.focus();
            });
          }}>{FILES_PANEL.copy.showMore(Math.min(left, FILES_PANEL.rowChunk))}</Button></li>
      ) : null}
      {list.truncated && left <= 0 ? <li role="none"><p role="note" style={pad} className="py-1 pr-2 text-xs text-muted-foreground">{FILES_PANEL.copy.capped(list.length, list.truncated)}</p></li> : null}
    </>
  );
}

/** Right-click / menu key on a row: the row's path and element (the menu anchors to it). */
export type RowMenu = (path: string, el: HTMLElement) => void;
interface NodeProps { root: string; version: number; node: FileNode; depth: number; selected: string | null; tabStop: string | null; onSelect: (p: string, other?: boolean) => void; onMenu?: RowMenu | undefined }

/**
 * ticket 1247 r2: the files this chat changed (project-relative) and every folder above them. A changed file shows its mark at the row's end,
 * a folder holding one a quiet dot, so the tree says where the agent worked without opening Changes.
 */
export const ChangedInChat = createContext<{ files: ReadonlySet<string>; dirs: ReadonlySet<string> }>({ files: new Set(), dirs: new Set() });
export function changedSets(paths: Iterable<string>): { files: ReadonlySet<string>; dirs: ReadonlySet<string> } {
  const files = new Set<string>();
  const dirs = new Set<string>();
  for (const p of paths) {
    files.add(p);
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  return { files, dirs };
}

/** Ticket 1782: draw the entries git ignores (dimmed). On by default. */
export const ShowIgnored = createContext(true);

/**
 * Ticket 1783: git state per file and, worked out from it, per folder (the worst state inside). Empty when the project is not a repository
 * or git did not answer: the tree then shows no mark at all.
 */
export interface GitView { files: Readonly<Record<string, GitFileState>>; dirs: Readonly<Record<string, GitFileState>> }
export const NO_GIT: GitView = { files: {}, dirs: {} };
export const GitStatusView = createContext<GitView>(NO_GIT);
export function gitView(files: Readonly<Record<string, GitFileState>>): GitView {
  const rank = new Map<string, number>(FILES_GIT.severity.map((k, i) => [k, i]));
  const dirs: Record<string, GitFileState> = {};
  for (const [p, st] of Object.entries(files)) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      const cur = dirs[d];
      if (cur === undefined || (rank.get(st) ?? 99) < (rank.get(cur) ?? 99)) dirs[d] = st;
    }
  }
  return { files, dirs };
}
/** The row's name colour per state (token classes, written out so the style scanner sees them). */
const GIT_TEXT: Record<GitFileState, string> = {
  modified: 'text-git-modified', added: 'text-git-added', untracked: 'text-git-untracked', deleted: 'text-git-deleted', renamed: 'text-git-renamed', conflict: 'text-git-conflict',
};
const GIT_DOT: Record<GitFileState, string> = {
  modified: 'bg-git-modified', added: 'bg-git-added', untracked: 'bg-git-untracked', deleted: 'bg-git-deleted', renamed: 'bg-git-renamed', conflict: 'bg-git-conflict',
};

/** Per-folder refresh counts. A change inside `src` bumps `src` only, not the root listing. */
export const DirTicks = createContext<Readonly<Record<string, number>>>({});

/** Children of an open directory: inline when the host sent them, otherwise one `files.tree` level on demand. */
function Children({ root, version, node, depth, selected, tabStop, onSelect, onMenu, panelId }: NodeProps & { panelId: string }) {
  const client = useClient();
  const ticks = useContext(DirTicks);
  const bust = (ticks[node.path] ?? 0) + version;
  const lazy = useAsync(
    () => (node.children ? Promise.resolve(node.children) : withTimeout(client.call('files.tree', { root, dir: node.path }), PANES.loadTimeoutMs, PANES.copy.tooSlow)),
    [root, node.path, node.children, bust],
  );
  if (!lazy.data) {
    return lazy.status === 'error'
      ? <p role="alert" className="py-1 text-xs text-error-foreground" style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + (depth + 1) * 3})` }}>{lazy.error}</p>
      : <><Skeleton className="mx-2 my-1 h-control-xs" /><SlowLoadNote className="px-3" /></>;
  }
  return (
    <ul role="group" id={panelId}>
      <Rows list={lazy.data} depth={depth + 1} render={(c) => <Node key={c.path} root={root} version={version} node={c} depth={depth + 1} selected={selected} tabStop={tabStop} onSelect={onSelect} onMenu={onMenu} />} />
    </ul>
  );
}

/**
 * A row. A folder is the one fold primitive (ticket 245): a right chevron before the name, the whole row is the button, and what the
 * user opened is remembered per project (the tree sits in a FoldScope), keyed by the folder's path.
 */
function Node({ root, version, node, depth, selected, tabStop, onSelect, onMenu }: NodeProps) {
  const isDir = node.kind === 'dir';
  const fold = useFold(isDir ? node.path : null, false);
  const open = isDir && fold.open;
  // Sockets, FIFOs, devices: listed so the tree is honest, but they cannot be read or previewed.
  const special = node.kind === 'other';
  // ticket 1779: a symbolic link shows a small link mark and where it leads; one whose target is gone is dimmed.
  const link = node.link;
  const linkLabel = link ? (link.broken ? FILE_ERRORS.linkMissing : link.outside ? FILE_ERRORS.linkOutside(link.target) : FILE_ERRORS.linkTo(link.target)) : '';
  const ignored = node.ignored === true;
  const dim = node.name.startsWith('.') || special || link?.broken === true;
  const changed = useContext(ChangedInChat);
  const git = useContext(GitStatusView);
  const gitState = isDir ? git.dirs[node.path] : git.files[node.path];
  const gitInfo = gitState ? FILES_GIT.states[gitState] : null;
  // The git mark is the fuller answer in a repository: it stands in for the "changed in this chat" mark on the same row.
  const mark = !gitState && (isDir ? changed.dirs.has(node.path) : changed.files.has(node.path));
  const hint = special ? 'Special file (socket, pipe or device): no preview' : linkLabel || (ignored ? FILES_PANEL.copy.ignoredHint : '');
  return (
    <li role="none">
      <Tooltip bare label={hint}>
      <button
        type="button"
        role="treeitem"
        data-path={node.path}
        data-depth={depth}
        {...(link ? { 'data-link': link.broken ? 'broken' : link.outside ? 'outside' : 'inside' } : {})}
        {...(ignored ? { 'data-ignored': '' } : {})}
        {...(gitState && !isDir ? { 'data-git': gitState } : {})}
        // One tab stop for the whole tree (roving): arrow keys move between rows.
        tabIndex={node.path === tabStop ? 0 : -1}
        aria-expanded={isDir ? open : undefined}
        aria-controls={isDir ? fold.buttonProps['aria-controls'] : undefined}
        aria-selected={node.path === selected}
        aria-disabled={special || undefined}
        aria-description={hint || undefined}
        onClick={(e) => { if (special) return; if (isDir) fold.toggle(e); else onSelect(node.path, e.metaKey); }}
        onContextMenu={(e) => { if (special || !onMenu) return; e.preventDefault(); onMenu(node.path, e.currentTarget); }}
        onKeyDown={(e) => { if (!special && onMenu && isContextMenuKey(e)) { e.preventDefault(); onMenu(node.path, e.currentTarget); } }}
        style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + depth * 3})` }}
        className={cn(
          'flex min-h-control-sm w-full items-center gap-1.5 rounded-md pr-2 text-left text-sm transition-quick focus-ring-inset',
          special ? 'cursor-default' : 'hover:bg-overlay-hover',
          node.path === selected && 'bg-overlay-selected text-foreground-strong',
          dim && 'text-muted-foreground',
          // Ticket 1782: an ignored entry is dimmed like VS Code does. Ticket 1783: a changed file takes its git colour (a changed file is never ignored).
          ignored && 'text-subtle-foreground opacity-70',
          gitState && !isDir && GIT_TEXT[gitState],
        )}
      >
        {isDir ? <FoldChevron open={open} /> : <span aria-hidden className="size-icon shrink-0" />}
        <FileIcon name={node.name} kind={isDir ? 'dir' : special ? 'other' : 'file'} open={open} />
        {/* ticket 1778: a long name is cut in the middle (its extension stays); the whole name is in the tooltip. data-kit/full-name feed the panel-fit measure (filesFit). */}
        <span data-kit="truncate" data-full-name={node.name} className="min-w-0 flex-1"><MiddleText text={node.name} /></span>
        {link ? <Link2 aria-label={FILE_ERRORS.linkMark} data-link-mark role="img" className="size-icon-sm shrink-0 text-subtle-foreground" /> : null}
        {gitState && gitInfo ? (
          isDir
            ? <Tooltip bare label={FILES_GIT.folderLabel}><span data-git-mark="dir" data-git-dir={gitState} role="img" aria-label={FILES_GIT.folderLabel} className={cn('ml-auto size-1.5 shrink-0 rounded-full', GIT_DOT[gitState])} /></Tooltip>
            : <Tooltip bare label={gitInfo.label}><span data-git-mark="file" aria-description={gitInfo.label} className={cn('ml-auto shrink-0 type-caption font-medium', GIT_TEXT[gitState])}>{gitInfo.letter}</span></Tooltip>
        ) : null}
        {mark ? (
          isDir
            ? <Tooltip bare label={FILES_PANEL.copy.changedInChatFolder}><span data-changed-mark="dir" role="img" aria-label={FILES_PANEL.copy.changedInChatFolder} className="ml-auto size-1.5 shrink-0 rounded-full bg-muted-foreground" /></Tooltip>
            : <Tooltip bare label={FILES_PANEL.copy.changedInChat}><span data-changed-mark="file" aria-description={FILES_PANEL.copy.changedInChat} className="ml-auto shrink-0 type-caption font-medium text-muted-foreground">{FILES_PANEL.copy.changedLetter}</span></Tooltip>
        ) : null}
      </button>
      </Tooltip>
      {open ? <Children root={root} version={version} node={node} depth={depth} selected={selected} tabStop={tabStop} onSelect={onSelect} onMenu={onMenu} panelId={fold.panelProps.id} /> : null}
    </li>
  );
}

export interface FileTreeProps { root: string; projectId: string; version: number; nodes: FileList; selected: string | null; onSelect: (p: string, other?: boolean) => void; onMenu?: RowMenu; /** Folder path → how many times that folder should re-list. */ dirTicks?: Readonly<Record<string, number>> }

/** The scope a project's Files folds are remembered under (also read by Expand all / Collapse all). */
export { filesFoldScope } from './filesFoldScope';

const items = (tree: HTMLElement): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>('[role=treeitem]:not([aria-disabled=true])')];
/** Tree rows plus a "Show more" control, in document order, so arrows can reach the control. */
const rowsAndMore = (tree: HTMLElement): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>('[role=treeitem]:not([aria-disabled=true]), [data-show-more]')];

/**
 * The WAI-ARIA tree keys (design 3.1): Up / Down move, Right opens a closed folder then enters it, Left closes an open folder then
 * goes to its parent, Home / End, Enter and Space act on the row (a native button). One tab stop (roving tabindex).
 */
export function FileTree({ root, projectId, version, nodes, selected, onSelect, onMenu, dirTicks }: FileTreeProps) {
  const tree = useRef<HTMLUListElement>(null);
  const [tabStop, setTabStop] = useState<string | null>(selected ?? nodes[0]?.path ?? null);
  // The row that holds the tab stop may be gone (its folder closed, a file removed): the first row takes over.
  useEffect(() => {
    const el = tree.current;
    if (!el) return;
    if (tabStop === null || !el.querySelector(`[data-path="${CSS.escape(tabStop)}"]`)) setTabStop(items(el)[0]?.dataset.path ?? null);
  });
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const el = tree.current;
    const cur = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem], [data-show-more]');
    if (!el || !cur) return;
    const rows = rowsAndMore(el);
    const i = rows.indexOf(cur);
    const go = (to: HTMLElement | undefined) => { if (to) { e.preventDefault(); to.focus(); } };
    const depth = Number(cur.dataset.depth);
    const isDir = cur.hasAttribute('aria-expanded');
    const expanded = cur.getAttribute('aria-expanded') === 'true';
    switch (e.key) {
      case 'ArrowDown': go(rows[i + 1]); break;
      case 'ArrowUp': go(rows[i - 1]); break;
      case 'Home': go(rows[0]); break;
      case 'End': go(rows.at(-1)); break;
      case 'ArrowRight':
        if (cur.hasAttribute('data-show-more')) break;
        if (isDir && !expanded) { e.preventDefault(); cur.click(); } else if (isDir && expanded) { const next = rows[i + 1]; if (next && Number(next.dataset.depth) > depth) go(next); }
        break;
      case 'ArrowLeft':
        if (cur.hasAttribute('data-show-more')) { go(rows[i - 1]); break; }
        if (isDir && expanded) { e.preventDefault(); cur.click(); } else { for (let j = i - 1; j >= 0; j--) if (Number(rows[j]!.dataset.depth) < depth) { go(rows[j]); break; } }
        break;
      default:
    }
  };
  return (
    <FoldScopeContext.Provider value={filesFoldScope(projectId)}>
    <DirTicks.Provider value={dirTicks ?? {}}>
      <ul ref={tree} role="tree" aria-label="Project files" className="flex flex-col p-1" onKeyDown={onKeyDown}
        onFocus={(e) => { const p = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]')?.dataset.path; if (p) setTabStop(p); }}>
        <Rows list={nodes} depth={0} render={(n) => <Node key={n.path} root={root} version={version} node={n} depth={0} selected={selected} tabStop={tabStop} onSelect={onSelect} onMenu={onMenu} />} />
      </ul>
    </DirTicks.Provider>
    </FoldScopeContext.Provider>
  );
}
