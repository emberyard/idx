import { CHANGED_FILES, DANGER_DIALOGS, FOLDS, LINE_WHY } from '#config';
import { Check, Code, FileDiff, Undo2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { FileDiff as FileDiffData } from '../host/rpc';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { fileMenu } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { useFileMenu } from '../files/useFileMenu';
import { joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { EMPTY_MESSAGES } from '../store/store';
import { AsyncBoundary, Button, Dialog, DialogFooter, DropdownMenu, EmptyState, FOLD_HEADER, FoldAllIconButton, FoldChevron, FoldScopeContext, IconButton, SkeletonList, Tabs, toast, Tooltip, TruncatePath, useFold, useScopeFoldAll } from '../ui';
import { projectRelative } from '../chat/paths';
import { useFoldRegion } from '../store/foldRegions';
import { type DiffLine, parsePatch, toSplitRows, turnsWithChanges } from './diff';
import { diffNum, diffTone } from './DiffLines';
import { LineWhyBar, type PickedLine, promptBefore } from './LineWhy';
import { plural } from '../lib/format';

const tone = diffTone;
const num = diffNum;

/** A row's pick: a deleted line is read on the old side, every other line on the new one. */
const pickOf = (path: string, l: DiffLine): PickedLine | null => {
  const line = l.kind === 'del' ? l.oldNo : l.newNo;
  return line === null ? null : { path, side: l.kind === 'del' ? 'old' : 'new', line };
};
const samePick = (a: PickedLine | null, b: PickedLine | null): boolean => !!a && !!b && a.path === b.path && a.side === b.side && a.line === b.line;
/** Props that make a diff row pickable (a click, or Enter / Space on it): ticket 684 "Why did this line change". */
function pickProps(p: PickedLine | null, picked: PickedLine | null, onPick?: (p: PickedLine) => void) {
  if (!p || !onPick) return {};
  return {
    'data-pickable': true, 'aria-selected': samePick(p, picked) || undefined, tabIndex: -1, title: LINE_WHY.copy.action,
    onClick: () => onPick(p),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p); } },
  };
}

function Cell({ line, path, picked, onPick }: { line: DiffLine | null; path: string; picked: PickedLine | null; onPick?: (p: PickedLine) => void }) {
  if (!line) return <div className="min-w-0 flex-1 bg-well-raised" />;
  return (
    <div {...pickProps(pickOf(path, line), picked, onPick)} className={cn('flex min-w-0 flex-1 cursor-pointer aria-selected:outline aria-selected:outline-1 aria-selected:-outline-offset-1 aria-selected:outline-primary', tone[line.kind])}>
      <span className={num}>{line.kind === 'add' ? line.newNo : line.oldNo}</span>
      <span className="whitespace-pre">{line.text}</span>
    </div>
  );
}

/** A revert the user asked for: a whole file, or one hunk (index into the file's patch). */
interface RevertAsk { path: string; wirePath: string; hunk?: number }
const revertKey = (path: string, hunk?: number) => (hunk === undefined ? path : `${path}#${hunk}`);

/** Revert button: disabled with a check once done, so a second press cannot fight the first. */
function RevertButton({ label, doneLabel, done, onClick }: { label: string; doneLabel: string; done: boolean; onClick: () => void }) {
  return (
    <Tooltip label={done ? 'Reverted' : 'Revert to before this turn'}>
      <IconButton label={done ? doneLabel : label} size="xs" variant="ghost-muted" disabled={done} onClick={onClick}>{done ? <Check /> : <Undo2 />}</IconButton>
    </Tooltip>
  );
}

interface FileSectionProps {
  file: FileDiffData; path: string; abs: string; mode: 'unified' | 'split'; target: boolean;
  reverted: ReadonlySet<string>; onRevert: (ask: RevertAsk) => void;
  /** ticket 684: the line picked for "Why did this line change" (wire path), and the pick handler (absent = not offered). */
  picked: PickedLine | null; onPick?: (p: PickedLine) => void;
}

function FileSection({ file, path, abs, mode, target, reverted, onRevert, picked, onPick }: FileSectionProps) {
  const editor = useEditor();
  // ticket 365: the same file menu as everywhere on the header (the click stays the fold).
  const deps = useFileDeps();
  const menu = useFileMenu<HTMLElement>(() => fileMenu(deps, { abs }), abs);
  // ticket 250: the one fold primitive; a file starts open and what you closed is remembered per project (keyed by the file's path).
  const fold = useFold(path, true);
  const open = fold.open;
  const hunks = useMemo(() => parsePatch(file.patch), [file.patch]);
  const textual = file.kind === undefined || file.kind === 'text';
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (target) ref.current?.scrollIntoView({ block: 'start' }); }, [target]);
  return (
    <section ref={(el) => { ref.current = el; menu.ref.current = el; }} onContextMenu={(e) => { if ((e.target as HTMLElement).closest('[data-diff-header]')) menu.onContextMenu(e); }} data-diff-path={path} data-target={target || undefined} className="border-b border-border data-[target]:bg-hover">
      <div className="flex h-control items-center pr-1">
        <button {...fold.buttonProps} data-diff-header className={cn(FOLD_HEADER, 'h-full flex-1 gap-2 pl-3 pr-2 text-xs')}>
          <FoldChevron open={open} />
          <TruncatePath path={path} className="flex-1 font-mono" />
          {file.kind === undefined || file.kind === 'text' ? (
            <>
              <span className="text-success-foreground tabular-nums">+{file.add}</span>
              <span className="text-diff-del tabular-nums">−{file.del}</span>
            </>
          ) : null}
        </button>
        {textual ? (
          <RevertButton label={`Revert ${path}`} doneLabel={`${path} reverted`} done={reverted.has(revertKey(file.path))}
            onClick={() => onRevert({ path, wirePath: file.path })} />
        ) : null}
        <Tooltip label="Open in editor">
          <IconButton label={`Open ${path} in ${editor.label}`} size="xs" variant="ghost-muted" onClick={() => editor.open(abs)}><Code /></IconButton>
        </Tooltip>
      </div>
      {menu.menu}
      {open && file.kind !== undefined && file.kind !== 'text' ? (
        <p {...fold.panelProps} className="px-3 pb-2 text-xs text-muted-foreground">{file.kind === 'binary' ? 'Binary file' : 'Too large to diff'}</p>
      ) : open ? (
        <div {...fold.panelProps} className="overflow-x-auto bg-well font-mono text-code-inline text-well-foreground">
          {hunks.map((h, i) => (
            <div key={h.header}>
              <div className="flex items-center pr-1">
                <span className="flex-1 px-3 py-1 text-well-muted">{h.header}</span>
                {hunks.length > 1 ? (
                  <RevertButton label={`Revert change ${i + 1} in ${path}`} doneLabel={`Change ${i + 1} in ${path} reverted`}
                    done={reverted.has(revertKey(file.path)) || reverted.has(revertKey(file.path, i))} onClick={() => onRevert({ path, wirePath: file.path, hunk: i })} />
                ) : null}
              </div>
              {mode === 'unified'
                ? h.lines.map((l, i) => (
                    <div key={i} data-testid="diff-row" data-kind={l.kind} {...pickProps(pickOf(file.path, l), picked, onPick)} className={cn('flex cursor-pointer aria-selected:outline aria-selected:outline-1 aria-selected:-outline-offset-1 aria-selected:outline-primary', tone[l.kind])}>
                      <span className={num}>{l.oldNo ?? ''}</span>
                      <span className={num}>{l.newNo ?? ''}</span>
                      <span className="whitespace-pre">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</span>
                    </div>
                  ))
                : toSplitRows(h).map((r, i) => (
                    <div key={i} data-testid="split-row" className="flex">
                      <Cell line={r.left} path={file.path} picked={picked} {...(onPick ? { onPick } : {})} />
                      <Cell line={r.right} path={file.path} picked={picked} {...(onPick ? { onPick } : {})} />
                    </div>
                  ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** The scope a project's Diff folds are remembered under (the file path is the fold id). */
export const diffFoldScope = (projectId: string): string => `diff:${projectId}`;

/**
 * The tree keys on the list of file headers (design 3.1): Up / Down / Home / End move between headers, Right opens a closed file,
 * Left closes an open one. Enter and Space are the native button. Inside a file's own buttons the keys are left alone.
 */
function headerKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const cur = (e.target as HTMLElement).closest<HTMLElement>('[data-diff-header]');
  if (!cur || cur !== e.target) return;
  const heads = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-diff-header]')];
  const i = heads.indexOf(cur);
  const go = (to: HTMLElement | undefined) => { if (to) { e.preventDefault(); to.focus(); } };
  const open = cur.getAttribute('aria-expanded') === 'true';
  if (e.key === 'ArrowDown') go(heads[i + 1]);
  else if (e.key === 'ArrowUp') go(heads[i - 1]);
  else if (e.key === 'Home') go(heads[0]);
  else if (e.key === 'End') go(heads.at(-1));
  else if (e.key === 'ArrowRight' && !open) { e.preventDefault(); cur.click(); }
  else if (e.key === 'ArrowLeft' && open) { e.preventDefault(); cur.click(); }
}

/** ticket 7: the project's diff, unless it is popped out into its own window (then it is shown there only). */
export function DiffView({ projectId }: { projectId: string }) {
  const popped = useIdx((s) => poppedElsewhere(s, { kind: 'diff', projectId, ref: {} }));
  return popped ? <PoppedOutStub view={popped} /> : <ProjectDiff projectId={projectId} />;
}

function ProjectDiff({ projectId }: { projectId: string }) {
  const client = useClient();
  const sessionId = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const target = useIdx((s) => s.diffTarget);
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const turns = useMemo(() => turnsWithChanges(messages), [messages]);
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const messageId = (target?.sessionId === sessionId ? target.messageId : null) ?? picked ?? turns.at(-1)?.messageId ?? null;
  const [asking, setAsking] = useState<RevertAsk | null>(null);
  // ticket 684: the picked line, and the prompt that opened this turn (the host traces lines from it). Picking is offered only when both are known.
  const [pickedLine, setPickedLine] = useState<{ messageId: string; pick: PickedLine } | null>(null);
  const promptId = useMemo(() => (messageId ? promptBefore(messages, messageId) : null), [messages, messageId]);
  const pickedLn = pickedLine && pickedLine.messageId === messageId ? pickedLine.pick : null;
  const [reverted, setReverted] = useState<{ turn: string | null; keys: ReadonlySet<string> }>({ turn: null, keys: new Set() });
  const revertedKeys = reverted.turn === messageId ? reverted.keys : new Set<string>();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRevert = async () => {
    const ask = asking;
    setAsking(null);
    if (!ask || !sessionId || !messageId) return;
    try {
      await client.call('session.revert', { sessionId, messageId, path: ask.wirePath, ...(ask.hunk === undefined ? {} : { hunk: ask.hunk }) });
      setReverted((r) => ({ turn: messageId, keys: new Set([...(r.turn === messageId ? r.keys : []), revertKey(ask.wirePath, ask.hunk)]) }));
      toast({ title: `Reverted ${ask.path}`, tone: 'success' });
    } catch (e) {
      toast({ title: "Couldn't revert", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };
  const diff = useAsync(
    () => (sessionId && messageId ? client.call('session.diff', { sessionId, messageId }) : Promise.resolve([])),
    [sessionId, messageId],
  );

  const files = diff.data ?? [];
  const foldScope = diffFoldScope(projectId);
  const fileIds = useMemo(() => files.map((f) => projectRelative(root, f.path)), [files, root]);
  const foldAll = useScopeFoldAll(foldScope, fileIds, true);
  // ticket 252: ⌥⌘E / ⇧⌥⌘E act here while focus is in the Diff list.
  useFoldRegion('diff', { expand: foldAll.expandAll, collapse: foldAll.collapseAll });
  if (!sessionId || turns.length === 0) return <EmptyState variant="page" icon={FileDiff} title="No changes in this chat yet" description="Files the agent edits show here, turn by turn." />;
  const turnIndex = turns.findIndex((t) => t.messageId === messageId);
  const wanted = target?.sessionId === sessionId && target.messageId === messageId ? target.path ?? null : null;
  return (
    <div data-fold-region="diff" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-control items-center gap-2 border-b border-border px-2">
        <DropdownMenu label="Turn" entries={turns.map((t, i) => ({ kind: 'item', id: t.messageId, label: `Turn ${i + 1} · ${plural(t.files, 'file')}`, checked: t.messageId === messageId, onSelect: () => setPicked(t.messageId) }))}
          trigger={(p) => <Button {...p} size="xs" variant="ghost">{turnIndex === turns.length - 1 ? 'Latest turn' : `Turn ${turnIndex + 1}`}</Button>} />
        <div className="flex-1" />
        {files.length >= FOLDS.diffMinFiles ? (
          <FoldAllIconButton allOpen={foldAll.allOpen} onToggle={foldAll.toggle} expandLabel={FOLDS.copy.expandAllFiles} collapseLabel={FOLDS.copy.collapseAllFiles} />
        ) : null}
        <Tabs label="Diff layout" value={mode} onValueChange={setMode} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" onKeyDown={headerKeys}>
        <FoldScopeContext.Provider value={foldScope}>
        <AsyncBoundary status={diff.status} error={diff.error} isEmpty={!diff.data || diff.data.length === 0} onRetry={diff.retry} errorTitle="Diff didn't load"
          skeleton={<div className="p-3"><SkeletonList rows={4} rowClassName="h-control" label="Loading diff" /></div>}
          errorState={<EmptyState variant="page" tone="error" icon={FileDiff} title="Diff didn't load" description={/^Unknown diff\b/.test(diff.error ?? '') ? CHANGED_FILES.diffGone : diff.error} action={<Button size="xs" variant="outline" onClick={diff.retry}>Retry</Button>} />}
          empty={<EmptyState variant="page" icon={FileDiff} title="Nothing changed in this turn" description="The agent read files or ran commands, but did not edit any." />}>
          {(diff.data ?? []).map((f) => {
            const rel = projectRelative(root, f.path);
            const abs = f.path.startsWith('/') ? f.path : joinPath(root, f.path);
            return <FileSection key={f.path} file={f} path={rel} abs={abs} mode={mode} target={rel === wanted} reverted={revertedKeys} onRevert={setAsking} picked={pickedLn} {...(promptId && messageId ? { onPick: (pick: PickedLine) => setPickedLine({ messageId, pick }) } : {})} />;
          })}
          {diff.data && diff.data.length > 0 ? <DiffEnd files={diff.data} /> : null}
        </AsyncBoundary>
        </FoldScopeContext.Provider>
      </div>
      {pickedLn && promptId ? <LineWhyBar sessionId={sessionId} promptId={promptId} picked={pickedLn} onClose={() => setPickedLine(null)} /> : null}
      <Dialog open={asking !== null} onOpenChange={(o) => { if (!o) setAsking(null); }} severity="danger" title={asking?.hunk === undefined ? DANGER_DIALOGS.revert.fileTitle : DANGER_DIALOGS.revert.hunkTitle} initialFocusRef={cancelRef}>
        <div className="flex flex-col gap-1 px-4 pt-1 text-sm text-muted-foreground">
          <p>{asking?.hunk === undefined ? DANGER_DIALOGS.revert.fileLost(asking?.path ?? '') : DANGER_DIALOGS.revert.hunkLost(asking.hunk + 1, asking.path)}</p>
          <p>{asking?.hunk === undefined ? DANGER_DIALOGS.revert.fileSafe : DANGER_DIALOGS.revert.hunkSafe}</p>
        </div>
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" onClick={() => setAsking(null)}>{DANGER_DIALOGS.cancel}</Button>
          <Button variant="destructive" onClick={() => void confirmRevert()}>{DANGER_DIALOGS.revert.confirm}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/** A quiet end mark under the last file, so a short diff reads as finished rather than cut off. */
function DiffEnd({ files }: { files: readonly { add: number; del: number }[] }) {
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  return (
    <div data-testid="diff-end" className="flex flex-col items-start gap-1 px-4 py-6 text-left text-xs text-subtle-foreground">
      <FileDiff aria-hidden className="size-icon-sm" />
      <p>
        End of changes · {plural(files.length, 'file')} ·{' '}
        <span className="tabular-nums text-success-foreground">+{add}</span>{' '}
        <span className="tabular-nums text-diff-del">−{del}</span>
      </p>
    </div>
  );
}
