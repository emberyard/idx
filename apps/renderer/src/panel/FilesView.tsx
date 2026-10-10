import { Code, FolderOpen, FolderTree } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, EmptyState, IconButton, SkeletonList } from '../ui';
import { FilePreview } from './FilePreview';
import { FileTree } from './FileTree';

export { previewKind } from './FilePreview';

export function FilesView({ projectId }: { projectId: string }) {
  const client = useClient();
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const tree = useAsync(() => (root ? client.call('files.tree', { root }) : Promise.resolve([])), [root, version]);

  // The host's watcher is refcounted per root: hold it while this view is mounted.
  useEffect(() => {
    if (!root) return;
    void client.call('files.watch', { root, on: true }).catch(() => {});
    const off = client.on('files.changed', (e) => { if (e.root === root && e.changes.length > 0) setVersion((v) => v + 1); });
    return () => {
      off();
      void client.call('files.watch', { root, on: false }).catch(() => {});
    };
  }, [client, root]);

  const abs = selected ? joinPath(root, selected) : null;
  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col border-r border-border">
        {selected && abs ? (
          <>
            <div className="flex h-control items-center gap-1 border-b border-border px-2">
              <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">{selected}</span>
              <IconButton label="Reveal in Finder" size="xs" variant="ghost-muted" onClick={() => void preload().revealInFinder(abs)}><FolderOpen /></IconButton>
              <IconButton label="Open in Cursor" size="xs" variant="ghost-muted" onClick={() => void preload().openInEditor(abs, 'cursor')}><Code /></IconButton>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FilePreview root={root} path={selected} /></div>
          </>
        ) : (
          <EmptyState compact icon={FolderTree} title="Pick a file to preview" />
        )}
      </section>
      <div className="w-file-tree shrink-0 overflow-y-auto">
        <AsyncBoundary status={tree.status} error={tree.error} isEmpty={!tree.data || tree.data.length === 0} onRetry={tree.retry} errorTitle="Files didn't load"
          skeleton={<div className="p-2"><SkeletonList rows={8} rowClassName="h-control-xs" label="Loading files" /></div>}
          empty={<EmptyState compact icon={FolderTree} title="This project has no files yet" />}>
          <FileTree root={root} version={version} nodes={tree.data ?? []} selected={selected} onSelect={setSelected} />
        </AsyncBoundary>
      </div>
    </div>
  );
}
