import { ChevronRight, File, Folder } from 'lucide-react';
import { useState } from 'react';
import type { FileNode } from '../host/rpc';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Skeleton } from '../ui';

interface NodeProps { projectId: string; version: number; node: FileNode; depth: number; selected: string | null; onSelect: (p: string) => void }

/** Children of an open directory: inline when the host sent them, otherwise one `files.tree` level on demand. */
function Children({ projectId, version, node, depth, selected, onSelect }: NodeProps) {
  const client = useClient();
  const lazy = useAsync(
    () => (node.children ? Promise.resolve(node.children) : client.call('files.tree', { projectId, dir: node.path })),
    [projectId, node.path, node.children, version],
  );
  if (!lazy.data) {
    return lazy.status === 'error'
      ? <p role="alert" className="py-1 text-2xs text-error-foreground" style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + (depth + 1) * 3})` }}>{lazy.error}</p>
      : <Skeleton className="mx-2 my-1 h-control-xs" />;
  }
  return (
    <ul role="group">
      {lazy.data.map((c) => <Node key={c.path} projectId={projectId} version={version} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />)}
    </ul>
  );
}

function Node({ projectId, version, node, depth, selected, onSelect }: NodeProps) {
  const [open, setOpen] = useState(false);
  const isDir = node.kind === 'dir';
  const dim = node.name.startsWith('.');
  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-expanded={isDir ? open : undefined}
        aria-selected={node.path === selected}
        onClick={() => (isDir ? setOpen(!open) : onSelect(node.path))}
        style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + depth * 3})` }}
        className={cn(
          'flex h-control-xs w-full items-center gap-1.5 rounded-sm pr-2 text-left text-xs transition-quick hover:bg-hover',
          node.path === selected && 'bg-hover text-foreground',
          dim && 'text-muted-foreground/60',
        )}
      >
        {isDir ? <ChevronRight aria-hidden className={cn('size-icon-status', open && 'rotate-90')} /> : <span aria-hidden className="size-icon-status" />}
        {isDir ? <Folder aria-hidden className="size-icon-sm text-muted-foreground" /> : <File aria-hidden className="size-icon-sm text-muted-foreground" />}
        <span className="truncate">{node.name}</span>
      </button>
      {isDir && open ? <Children projectId={projectId} version={version} node={node} depth={depth} selected={selected} onSelect={onSelect} /> : null}
    </li>
  );
}

export interface FileTreeProps { projectId: string; version: number; nodes: FileNode[]; selected: string | null; onSelect: (p: string) => void }
export function FileTree({ projectId, version, nodes, selected, onSelect }: FileTreeProps) {
  return (
    <ul role="tree" aria-label="Project files" className="flex flex-col p-1">
      {nodes.map((n) => <Node key={n.path} projectId={projectId} version={version} node={n} depth={0} selected={selected} onSelect={onSelect} />)}
    </ul>
  );
}
