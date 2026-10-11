import { ChevronRight, Code, FileDiff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileDiff as FileDiffData } from '../host/rpc';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES } from '../store/store';
import { AsyncBoundary, DropdownMenu, Button, EmptyState, IconButton, SkeletonList, Tabs, Tooltip, TruncatePath } from '../ui';
import { projectRelative } from '../chat/paths';
import { type DiffLine, parsePatch, toSplitRows, turnsWithChanges } from './diff';

const tone = { add: 'bg-diff-add-surface border-l-3 border-diff-add', del: 'bg-diff-del-surface border-l-3 border-diff-del', ctx: 'border-l-3 border-transparent' } as const;
const num = 'w-10 shrink-0 select-none pr-2 text-right text-well-muted tabular-nums';

function Cell({ line }: { line: DiffLine | null }) {
  if (!line) return <div className="min-w-0 flex-1 bg-well-raised" />;
  return (
    <div className={cn('flex min-w-0 flex-1', tone[line.kind])}>
      <span className={num}>{line.kind === 'add' ? line.newNo : line.oldNo}</span>
      <span className="whitespace-pre">{line.text}</span>
    </div>
  );
}

function FileSection({ file, path, abs, mode, target }: { file: FileDiffData; path: string; abs: string; mode: 'unified' | 'split'; target: boolean }) {
  const editor = useEditor();
  const [open, setOpen] = useState(true);
  const hunks = useMemo(() => parsePatch(file.patch), [file.patch]);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (target) ref.current?.scrollIntoView({ block: 'start' }); }, [target]);
  return (
    <section ref={ref} data-diff-path={path} data-target={target || undefined} className="border-b border-border data-[target]:bg-hover">
      <div className="flex h-control items-center pr-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3 pr-2 text-left text-xs">
          <ChevronRight aria-hidden className={cn('size-icon-status', open && 'rotate-90')} />
          <TruncatePath path={path} className="flex-1 font-mono" />
          {file.kind === undefined || file.kind === 'text' ? (
            <>
              <span className="text-success-foreground tabular-nums">+{file.add}</span>
              <span className="text-error-foreground tabular-nums">−{file.del}</span>
            </>
          ) : null}
        </button>
        <Tooltip label="Open in editor">
          <IconButton label={`Open ${path} in ${editor.label}`} size="xs" variant="ghost-muted" onClick={() => editor.open(abs)}><Code /></IconButton>
        </Tooltip>
      </div>
      {open && file.kind !== undefined && file.kind !== 'text' ? (
        <p className="px-3 pb-2 text-xs text-muted-foreground">{file.kind === 'binary' ? 'Binary file' : 'Too large to diff'}</p>
      ) : open ? (
        <div className="overflow-x-auto bg-well font-mono text-code-inline text-well-foreground">
          {hunks.map((h) => (
            <div key={h.header}>
              <div className="px-3 py-1 text-well-muted">{h.header}</div>
              {mode === 'unified'
                ? h.lines.map((l, i) => (
                    <div key={i} data-testid="diff-row" data-kind={l.kind} className={cn('flex', tone[l.kind])}>
                      <span className={num}>{l.oldNo ?? ''}</span>
                      <span className={num}>{l.newNo ?? ''}</span>
                      <span className="whitespace-pre">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</span>
                    </div>
                  ))
                : toSplitRows(h).map((r, i) => (
                    <div key={i} data-testid="split-row" className="flex">
                      <Cell line={r.left} />
                      <Cell line={r.right} />
                    </div>
                  ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function DiffView({ projectId }: { projectId: string }) {
  const client = useClient();
  const sessionId = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const target = useIdx((s) => s.diffTarget);
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const turns = useMemo(() => turnsWithChanges(messages), [messages]);
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const messageId = (target?.sessionId === sessionId ? target.messageId : null) ?? picked ?? turns.at(-1)?.messageId ?? null;
  const diff = useAsync(
    () => (sessionId && messageId ? client.call('session.diff', { sessionId, messageId }) : Promise.resolve([])),
    [sessionId, messageId],
  );

  if (!sessionId || turns.length === 0) return <EmptyState compact icon={FileDiff} title="No changes in this session yet" />;
  const turnIndex = turns.findIndex((t) => t.messageId === messageId);
  const wanted = target?.sessionId === sessionId && target.messageId === messageId ? target.path ?? null : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-control items-center gap-2 border-b border-border px-2">
        <DropdownMenu label="Turn" entries={turns.map((t, i) => ({ kind: 'item', id: t.messageId, label: `Turn ${i + 1} · ${t.files} files`, checked: t.messageId === messageId, onSelect: () => setPicked(t.messageId) }))}
          trigger={(p) => <Button {...p} size="xs" variant="ghost">{turnIndex === turns.length - 1 ? 'Latest turn' : `Turn ${turnIndex + 1}`}</Button>} />
        <div className="flex-1" />
        <Tabs label="Diff layout" value={mode} onValueChange={setMode} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AsyncBoundary status={diff.status} error={diff.error} isEmpty={!diff.data || diff.data.length === 0} onRetry={diff.retry} errorTitle="Diff didn't load"
          skeleton={<div className="p-3"><SkeletonList rows={4} rowClassName="h-control" label="Loading diff" /></div>}
          empty={<EmptyState compact icon={FileDiff} title="This turn changed no files" />}>
          {(diff.data ?? []).map((f) => {
            const rel = projectRelative(root, f.path);
            const abs = f.path.startsWith('/') ? f.path : joinPath(root, f.path);
            return <FileSection key={f.path} file={f} path={rel} abs={abs} mode={mode} target={rel === wanted} />;
          })}
        </AsyncBoundary>
      </div>
    </div>
  );
}
