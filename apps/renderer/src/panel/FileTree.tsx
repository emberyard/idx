import { ChevronRight, File, FileX, Folder } from 'lucide-react';
import { useState } from 'react';
import type { FileNode } from '../host/rpc';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Skeleton, Truncate } from '../ui';

/** Right-click / menu key on a row: the row's path and element (the menu anchors to it). */
export type RowMenu = (path: string, el: HTMLElement) => void;
interface NodeProps { root: string; version: number; node: FileNode; depth: number; selected: string | null; onSelect: (p: string) => void; onMenu?: RowMenu | undefined }

/** Children of an open directory: inline when the host sent them, otherwise one `files.tree` level on demand. */
function Children({ root, version, node, depth, selected, onSelect, onMenu }: NodeProps) {
  const client = useClient();
  const lazy = useAsync(
    () => (node.children ? Promise.resolve(node.children) : client.call('files.tree', { root, dir: node.path })),
    [root, node.path, node.children, version],
  );
  if (!lazy.data) {
    return lazy.status === 'error'
      ? <p role="alert" className="py-1 text-2xs text-error-foreground" style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + (depth + 1) * 3})` }}>{lazy.error}</p>
      : <Skeleton className="mx-2 my-1 h-control-xs" />;
  }
  return (
    <ul role="group">
      {lazy.data.map((c) => <Node key={c.path} root={root} version={version} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} onMenu={onMenu} />)}
    </ul>
  );
}

function Node({ root, version, node, depth, selected, onSelect, onMenu }: NodeProps) {
  const [open, setOpen] = useState(false);
  const isDir = node.kind === 'dir';
  // Sockets, FIFOs, devices: listed so the tree is honest, but they cannot be read or previewed.
  const special = node.kind === 'other';
  const dim = node.name.startsWith('.') || special;
  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-expanded={isDir ? open : undefined}
        aria-selected={node.path === selected}
        aria-disabled={special || undefined}
        title={special ? 'Special file (socket, pipe or device): no preview' : undefined}
        onClick={() => { if (special) return; if (isDir) setOpen(!open); else onSelect(node.path); }}
        onContextMenu={(e) => { if (special || !onMenu) return; e.preventDefault(); onMenu(node.path, e.currentTarget); }}
        onKeyDown={(e) => { if (!special && onMenu && isContextMenuKey(e)) { e.preventDefault(); onMenu(node.path, e.currentTarget); } }}
        style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + depth * 3})` }}
        className={cn(
          'flex h-control-xs w-full items-center gap-1.5 rounded-sm pr-2 text-left text-xs transition-quick',
          special ? 'cursor-default' : 'hover:bg-hover',
          node.path === selected && 'bg-hover text-foreground',
          dim && 'text-subtle-foreground',
        )}
      >
        {isDir ? <ChevronRight aria-hidden className={cn('size-icon-status', open && 'rotate-90')} /> : <span aria-hidden className="size-icon-status" />}
        {isDir ? <Folder aria-hidden className="size-icon-sm text-muted-foreground" /> : special ? <FileX aria-hidden className="size-icon-sm text-muted-foreground" /> : <File aria-hidden className="size-icon-sm text-muted-foreground" />}
        <Truncate text={node.name} />
      </button>
      {isDir && open ? <Children root={root} version={version} node={node} depth={depth} selected={selected} onSelect={onSelect} onMenu={onMenu} /> : null}
    </li>
  );
}

export interface FileTreeProps { root: string; version: number; nodes: FileNode[]; selected: string | null; onSelect: (p: string) => void; onMenu?: RowMenu }
export function FileTree({ root, version, nodes, selected, onSelect, onMenu }: FileTreeProps) {
  return (
    <ul role="tree" aria-label="Project files" className="flex flex-col p-1">
      {nodes.map((n) => <Node key={n.path} root={root} version={version} node={n} depth={0} selected={selected} onSelect={onSelect} onMenu={onMenu} />)}
    </ul>
  );
}
