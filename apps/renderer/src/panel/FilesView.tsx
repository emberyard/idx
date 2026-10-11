import { LAYOUT } from '#config';
import { ChevronLeft, Code, Copy, FolderOpen, FolderTree } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { joinPath } from '../lib/fileUrl';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, EmptyState, IconButton, SkeletonList, Tooltip, TruncatePath } from '../ui';
import { FilePreview } from './FilePreview';
import { FileTree } from './FileTree';

export { previewKind } from './FilePreview';

export function FilesView({ projectId }: { projectId: string }) {
  const editor = useEditor();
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
  const frame = useRef<HTMLDivElement>(null);
  // Wide: tree left, preview right. Narrow: the tree fills the panel; a picked file replaces it, with a way back.
  const narrow = useNarrowerThan(frame, LAYOUT.filesSplitMinWidth);
  const [showPreview, setShowPreview] = useState(false);
  const pick = (path: string) => { setSelected(path); setShowPreview(true); };
  const previewOnly = narrow && showPreview && selected !== null;
  const treeOnly = narrow && !previewOnly;
  return (
    <div ref={frame} className="flex min-h-0 flex-1">
      <div hidden={previewOnly} className={cn('overflow-y-auto', treeOnly ? 'min-w-0 flex-1' : 'w-file-tree shrink-0 border-r border-border')}>
        <AsyncBoundary status={tree.status} error={tree.error} isEmpty={!tree.data || tree.data.length === 0} onRetry={tree.retry} errorTitle="Files didn't load"
          skeleton={<div className="p-2"><SkeletonList rows={8} rowClassName="h-control-xs" label="Loading files" /></div>}
          empty={<EmptyState compact icon={FolderTree} title="This project has no files yet" />}>
          <FileTree root={root} version={version} nodes={tree.data ?? []} selected={selected} onSelect={pick} />
        </AsyncBoundary>
      </div>
      {treeOnly ? null : (
        <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col">
          {selected && abs ? (
            <>
              <div className="flex h-control items-center gap-1 border-b border-border px-2">
                {previewOnly ? (
                  <IconButton label="Back to files" size="xs" variant="ghost-muted" onClick={() => setShowPreview(false)}><ChevronLeft /></IconButton>
                ) : null}
                <TruncatePath path={selected} className="flex-1 font-mono text-2xs text-muted-foreground" />
                <Tooltip label="Copy path" side="bottom">
                  <IconButton label="Copy path" size="xs" variant="ghost-muted" onClick={() => void copyText(abs, 'Path')}><Copy /></IconButton>
                </Tooltip>
                <Tooltip label="Reveal in Finder" side="bottom">
                  <IconButton label="Reveal in Finder" size="xs" variant="ghost-muted" onClick={() => void preload().revealInFinder(abs)}><FolderOpen /></IconButton>
                </Tooltip>
                <Tooltip label={`Open in ${editor.label}`} side="bottom">
                  <IconButton label={`Open in ${editor.label}`} size="xs" variant="ghost-muted" onClick={() => editor.open(abs)}><Code /></IconButton>
                </Tooltip>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FilePreview root={root} path={selected} /></div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-4"><p className="text-xs text-muted-foreground">Pick a file to preview</p></div>
          )}
        </section>
      )}
    </div>
  );
}
