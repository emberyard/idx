import { CHANGED_FILES, SNAPSHOTS } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { REVIEW } from '@idx/protocol/config-review';
import { Ellipsis, FileText, Image as ImageIcon } from 'lucide-react';
import { Fragment, type KeyboardEvent, memo, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useChatRoster } from '../agentruns/useRoster';
import { useDetails } from '../details/useDetails';
import { openMade } from '../info/infoTab';
import { chatOutputs, type OutputRow } from '../info/outputs';
import { shownPath } from '../info/paths';
import { usePaneCommands } from '../panel/RightPanel';
import { cn } from '../lib/cn';
import { CheckGlyph } from '../ship/CheckGlyph';
import { DiffCounts } from '../ship/DiffCounts';
import { failingRunIds, FixStatus, RerunLink, ShipAction, ShipSheets, UndoCommit, useShipRun, useShipState, WhatAgentGets } from '../ship/ShipParts';
import { markUndone, openSheet, useHasShipBar } from '../ship/shipStore';
import { UndoTurn } from '../ship/UndoTurn';
import type { Message, OrchRow } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, DropdownMenu, FoldChevron, IconButton, toast, Tooltip, Truncate, useFold } from '../ui';
import { buildTimeline } from './timeline';
import { useMessageFacts } from './useMessageFacts';
import { ChangedRow, fileWasCommitted, type CardFile } from './ChangedRow';
import { lastSummaryId } from './MeasuredChip';
import { isInsideProject, projectRelative } from './paths';
import type { Answer, TurnChecks } from './timeline';
import { useAnswerResult } from './VerdictRows';

const C = CALM_SCREEN.copy;
const R = REVIEW.copy;

interface BlockProps {
  sessionId: string;
  /** The turn's `files_changed` message; '' when the turn changed nothing. */
  messageId: string;
  files: CardFile[];
  diffAvailable: boolean;
  /** This agent reported no edits and snapshots cannot say either. */
  unknownEdits?: boolean | undefined;
  checks?: TurnChecks | undefined;
  /** Under a finished answer, so a change nothing checked is said. */
  answered?: boolean | undefined;
  /** The newest answer of the chat. */
  newestAnswer?: boolean | undefined;
  /** Tests can pin it; absent = the newest `files_changed` message of the chat. */
  newestChange?: boolean | undefined;
  enter?: boolean | undefined;
}

/** After a commit the block offers one undo (Undo commit); the files' Undo waits here for the reply's ... menu, by `files_changed` message. */
export const useMovedUndo = create<{ open: Record<string, () => void> }>(() => ({ open: {} }));

const NO_WORKERS: readonly OrchRow[] = [];
const NO_MADE: readonly OutputRow[] = [];
const toolResults = (messages: readonly Message[]): number => messages.reduce((n, m) => n + m.parts.filter((p) => p.type === 'tool_result' && p.streaming !== true).length, 0);

/**
 * The reports and pictures this chat and its helpers made, newest first, also ones outside the project. Sent files stand in their own answer.
 * The list reads the whole chat, so it waits for a quiet moment and is built again only when a step has finished, never while words stream.
 */
function useMadeFiles(sessionId: string): readonly OutputRow[] {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (typeof requestIdleCallback !== 'function') { setSettled(true); return undefined; }
    const id = requestIdleCallback(() => setSettled(true), { timeout: CALM_SCREEN.made.settleMs });
    return () => cancelIdleCallback(id);
  }, []);
  const { board } = useChatRoster(sessionId);
  const workers = board && !board.child ? board.rows : NO_WORKERS;
  const root = useIdx((s) => { const id = s.sessions[sessionId]?.projectId; return id ? s.projects[id]?.path ?? '' : ''; });
  const messages = useMessageFacts(sessionId);
  const finished = useMemo(() => toolResults(messages), [messages]);
  return useMemo(() => (settled ? chatOutputs(buildTimeline(messages, false), root, workers).filter((r) => r.kind !== 'changed' && !r.sent) : NO_MADE),
    [settled, finished, root, workers]); // eslint-disable-line react-hooks/exhaustive-deps
}

function MadeRow({ sessionId, made, root }: { sessionId: string; made: readonly OutputRow[]; root: string }) {
  const details = useDetails(sessionId);
  const panes = usePaneCommands();
  const more = made.length - CALM_SCREEN.made.max;
  return (
    <div data-testid="result-made" className="-ml-2 flex min-w-0 flex-wrap items-center gap-1">
      {made.slice(0, CALM_SCREEN.made.max).map((r) => {
        const { name: path, hover } = shownPath(r.path, root);
        const name = path.slice(path.lastIndexOf('/') + 1);
        const Icon = r.kind === 'picture' ? ImageIcon : FileText;
        return (
          <Button key={r.path} look="text" variant="quiet" size="sm" data-made={name} onClick={() => details.open({ kind: 'file', id: r.path })} className="min-w-0 max-w-64 gap-2 type-meta font-normal text-foreground">
            <Icon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={name} full={hover ? `${name} \u00b7 ${hover}` : path} />
          </Button>
        );
      })}
      {more > 0 ? <Button look="text" variant="quiet" size="sm" data-made-more aria-label={C.moreMadeLabel(more)} onClick={() => openMade(panes, sessionId)} className="type-meta font-normal text-muted-foreground">{C.moreMade(more)}</Button> : null}
    </div>
  );
}

/**
 * ticket 1918, 1940: the one result block of a reply, the same on every turn: what the app saw itself (files, how each check ended) in one calm
 * line, and the few things to do about it. It is drawn with the reply from the turn's own rows; the newest one also lists the reports and pictures the
 * chat made. No files, no checks, nothing made: nothing.
 */
export const ResultBlock = memo(function ResultBlock({ sessionId, itemId, answer, latest }: { sessionId: string; itemId: string; answer: Answer; latest: boolean }) {
  const changed = answer.changed;
  if (!latest && (changed?.files.length ?? 0) === 0 && !answer.checks) return null;
  const props: BlockProps = { sessionId, messageId: changed?.messageId ?? '', files: changed?.files ?? NONE, diffAvailable: changed?.diff === true, checks: answer.checks, answered: true, newestAnswer: latest };
  return latest ? <Latest {...props} itemId={itemId} /> : <Block {...props} />;
});
const NONE: CardFile[] = [];

/** The newest answer also asks the Mac, which sees files written after a run (a later edit by hand or a command). The line keeps its place. */
function Latest({ itemId, ...props }: BlockProps & { itemId: string }) {
  const turn = useIdx((s) => lastSummaryId(s.messages[props.sessionId]));
  const { result } = useAnswerResult(props.sessionId, turn);
  const d = result?.replyId && itemId.startsWith(`${result.replyId}-`) ? result.detail : undefined;
  const made = useMadeFiles(props.sessionId);
  const checks = d ? { checks: d.checks, unproven: d.unproven ?? [] } : props.checks;
  if (props.files.length === 0 && !checks && made.length === 0) return null;
  return <Block {...props} checks={checks} made={made} />;
}

/** A turn that changed files and ended with no answer to stand under: the same block on its own. */
export function FilesResult(props: Omit<BlockProps, 'checks' | 'answered' | 'newestAnswer'>) {
  return <Block {...props} />;
}

/** The newest change of the chat: only its block shows where the work is now (the ship state belongs to the chat, not to a turn). */
function useIsNewestChange(sessionId: string, messageId: string, override: boolean | undefined): boolean {
  const newest = useIdx((s) => {
    const msgs = s.messages[sessionId];
    if (!msgs) return null;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]!.parts.some((p) => p.type === 'files_changed')) return msgs[i]!.id;
    return null;
  });
  return override ?? (newest === null || newest === messageId);
}

function Block({ sessionId, messageId, files, diffAvailable, unknownEdits = false, checks: ran, answered = false, newestAnswer = false, newestChange, enter = false, made = NO_MADE }: BlockProps & { made?: readonly OutputRow[] }) {
  const actions = useActions();
  const client = useClient();
  const changes = files.length > 0 || unknownEdits;
  const latest = useIsNewestChange(sessionId, messageId, newestChange) && changes;
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const snaps = useLab(SNAPSHOTS.labId).allows({ projectId });
  const ship = useShipState(sessionId, { ask: latest });
  const barOnScreen = useHasShipBar(sessionId);
  const [undoOpen, setUndoOpen] = useState(false);
  const list = useFold(`${messageId}:files`, false);
  const all = useFold(`${messageId}:files-all`, false);
  const undone = ship.ui.undone[messageId] ?? null;
  const shipState = latest && !unknownEdits && undone === null ? ship.state : null;
  const run = useShipRun(sessionId, shipState, ship.review?.fixSends ?? 0);

  const rootSet = new Set(ship.ui.reverted[messageId] ?? []);
  const revertedAt = (f: CardFile, rel: string): boolean => f.reverted === true || rootSet.has(rel) || rootSet.has(f.path);
  const reverted = files.filter((f) => revertedAt(f, projectRelative(root, f.path))).length;
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  // Accept stages a change: the newest block counts the files with something accepted.
  const marks = latest ? ship.review?.accepted ?? [] : [];
  const accepted = files.filter((f) => marks.some((m) => m.path === projectRelative(root, f.path) || m.path === f.path)).length;
  // After a commit from this window: which files it took, and which it left out.
  const taken = ship.ui.committedPaths;
  const inCommit = (f: CardFile): boolean => fileWasCommitted(taken, projectRelative(root, f.path), f.path);
  const uncommitted = files.filter((f) => !inCommit(f) && !revertedAt(f, projectRelative(root, f.path)));
  const left = latest && taken !== null && (shipState?.kind === 'committed' || shipState?.kind === 'changed' || shipState?.kind === 'pushed') ? uncommitted : [];
  // An older reply offers Commit only while git lists one of its own files as changed. Git is not asked once per reply: the last read is used.
  const git = ship.ui.git;
  const dirty = new Set(git?.dirtyFiles);
  const olderCommit = !latest && undone === null && ship.ui.sheet === null && uncommitted.some((f) => dirty.has(projectRelative(git?.folder ?? '', f.path)));

  // A sheet opened from the menu, the palette or the header is not left below the fold.
  const sheetHere = changes && !barOnScreen && ship.ui.sheet !== null && (ship.ui.sheetAt === null ? latest : ship.ui.sheetAt === messageId);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ship.ui.sheet !== null) sheetRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, [ship.ui.sheet]);

  const checks = ran?.checks ?? [];
  const unproven = ran?.unproven ?? [];
  const failed = checks.filter((c) => !c.ok).map((c) => c.label);
  const words = [
    ...checks.map((c) => ({ key: c.id, ok: c.ok as boolean | null, text: c.ok ? C.checkOk(c.label) : C.checkFailed(c.label) })),
    ...unproven.map((c) => ({ key: c.id, ok: null, text: C.checkUnproven(c.label, c.state) })),
    ...(answered && files.length > 0 && checks.length === 0 && unproven.length === 0 ? [{ key: 'none', ok: null, text: C.noCheck }] : []),
    ...(accepted > 0 && undone === null ? [{ key: 'accepted', ok: null, text: R.card.accepted(accepted) }] : []),
    // ticket 1934: work newer than the pull request still says where the pull request stands.
    ...(shipState?.kind === 'changed' && shipState.note ? [{ key: 'pr', ok: null, text: shipState.note }] : []),
  ];
  const head = unknownEdits ? R.card.unknownEdits : undone ? R.answerChip.undone(undone.files) : reverted > 0 ? R.card.partlyReverted(files.length, reverted) : C.filesChanged(files.length);

  const review = (): void => actions.openDiff({ sessionId, messageId });
  const undoTheUndo = (): void => {
    if (!undone?.undoId) { markUndone(sessionId, messageId, null); return; }
    void client.call('session.snapshotUndo', { sessionId, messageId, undoId: undone.undoId }).then(() => markUndone(sessionId, messageId, null), (e: unknown) => toast({ title: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const commitOlder = (): void => openSheet(sessionId, 'commit', messageId);
  const key = (e: KeyboardEvent<HTMLElement>): void => {
    // Only while the block itself has focus (Tab or a click): never moved here by the app, never while typing in a field inside it.
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'r' || k === 'enter') { e.preventDefault(); if (undone) undoTheUndo(); else review(); }
    else if (k === 'u' && snaps && !working && !unknownEdits && !undone) { e.preventDefault(); setUndoOpen(true); }
    else if (k === 'c' && (run || olderCommit)) { e.preventDefault(); if (run) run(); else commitOlder(); }
  };

  const undo = (
    <Button size="sm" variant="quiet" data-testid="turn-end-undo" disabled={working} aria-expanded={undoOpen} {...(working ? { 'aria-description': SNAPSHOTS.copy.working } : {})} onClick={() => setUndoOpen((v) => !v)}>{C.undo}</Button>
  );
  const isOutside = (f: CardFile): boolean => root !== '' && !isInsideProject(root, f.path);
  const ordered = [...files.filter((f) => !isOutside(f)), ...files.filter(isOutside)];
  const shown = all.open ? ordered : ordered.slice(0, CHANGED_FILES.shown);
  const row = (f: CardFile) => { const rel = projectRelative(root, f.path); return <ChangedRow key={f.path} showCounts={files.length > 1} file={f} rel={rel} sessionId={sessionId} messageId={messageId} diffAvailable={diffAvailable} reverted={revertedAt(f, rel)} commit={latest && inCommit(f) ? ship.ui.committed?.sha.slice(0, 7) ?? null : null} />; };
  const runIds = failingRunIds(ship.checks);
  // Committed: Undo commit is the one undo on show; the files' Undo moves into the ... menu (the reply's, else one of the block's own).
  const moved = shipState?.kind === 'committed' && Boolean(shipState.sha) && files.length > 0 && snaps && !undone && !working;
  useEffect(() => {
    if (!moved || !answered) return undefined;
    useMovedUndo.setState((s) => ({ open: { ...s.open, [messageId]: () => setUndoOpen(true) } }));
    return () => useMovedUndo.setState((s) => { const { [messageId]: _gone, ...open } = s.open; return { open }; });
  }, [moved, answered, messageId]);
  // Reports and pictures not already among this reply's files.
  const listed = new Set(files.map((f) => projectRelative(root, f.path)));
  const extra = made.filter((r) => !listed.has(projectRelative(root, r.path)));
  const failing = shipState?.kind === 'pr-failing';

  return (
    <div data-testid="result-block" data-files={files.length} data-latest={latest || undefined} data-session={sessionId}
      {...(changes ? { role: 'region', 'aria-label': R.tabLabel, tabIndex: 0, onKeyDown: key } : {})}
      className={cn('focus-ring mt-2 flex min-w-0 flex-col gap-1 rounded-sm', enter && 'animate-message-in')}>
      {changes || words.length > 0 ? (
      <div className="flex min-h-control-sm min-w-0 flex-wrap items-center gap-x-2 gap-y-1 type-meta text-muted-foreground">
        {changes ? (
          files.length > 0 ? (
            <Button look="text" variant="quiet" size="sm" {...list.buttonProps} data-testid="turn-end-head" className="-ml-2 gap-2 type-meta text-foreground">
              <FoldChevron open={list.open} />
              <span>{head}</span>
              {undone ? null : <DiffCounts add={add} del={del} />}
            </Button>
          ) : <span data-testid="turn-end-head" className="text-foreground">{head}</span>
        ) : null}
        {words.map((w, i) => (
          <Fragment key={w.key}>
            {i > 0 || changes ? <span aria-hidden>{'\u00b7'}</span> : null}
            <span data-check={w.key} className={cn(w.ok === false && 'text-danger-text')}>{w.text}</span>
          </Fragment>
        ))}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {olderCommit ? <Button size="sm" variant="secondary" data-testid="result-commit" onClick={commitOlder}>{R.card.commit}</Button> : null}
          {failed.length > 0 && newestAnswer ? (
            <Tooltip label={C.askToFixHelp}><Button size="sm" variant="secondary" data-testid="answer-fix" onClick={() => actions.mentionInComposer(C.fixText(failed.join(', ')))}>{C.askToFix}</Button></Tooltip>
          ) : null}
          {changes ? <Button size="sm" variant="quiet" data-testid="result-changes" onClick={review}>{unknownEdits ? R.card.showUncommitted : C.seeChanges}</Button> : null}
          {files.length > 0 && snaps && !undone && !moved ? (working ? <Tooltip label={SNAPSHOTS.copy.working}>{undo}</Tooltip> : undo) : null}
          {moved && !answered ? (
            <DropdownMenu label={R.card.more} align="end" entries={[{ kind: 'item', id: 'undo-files', label: R.card.undoFiles, onSelect: () => setUndoOpen(true) }]}
              trigger={(p) => <IconButton {...p} label={R.card.more} size="sm" variant="quiet"><Ellipsis /></IconButton>} />
          ) : null}
          {undone ? <Button size="sm" variant="quiet" data-testid="result-undo-the-undo" onClick={undoTheUndo}>{R.card.undoTheUndo}</Button> : null}
          {shipState?.kind === 'changed' && left.length === 0 ? <ShipAction sessionId={sessionId} state={shipState} fixSends={ship.review?.fixSends ?? 0} /> : null}
        </span>
      </div>
      ) : null}
      {files.length > 0 && list.open ? (
        <ul {...list.panelProps}>
          {shown.map((f, i) => (
            <Fragment key={f.path}>
              {isOutside(f) && (i === 0 || !isOutside(shown[i - 1]!)) ? <li role="presentation" data-outside className="px-2 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{CHANGED_FILES.outside}</li> : null}
              {row(f)}
            </Fragment>
          ))}
          {files.length > CHANGED_FILES.shown ? (
            <li role="presentation">
              <Button look="text" variant="quiet" size="sm" {...all.buttonProps} data-files-more className="w-full justify-start gap-1.5">
                <FoldChevron open={all.open} />
                <span>{all.open ? CHANGED_FILES.less : CHANGED_FILES.more(files.length - CHANGED_FILES.shown)}</span>
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {extra.length > 0 ? <MadeRow sessionId={sessionId} made={extra} root={root} /> : null}
      {left.length > 0 ? (
        <div data-testid="turn-end-left" className="flex min-h-control-sm min-w-0 items-center gap-2 type-meta text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{R.card.notCommitted(left.length)}</span>
          <Button size="sm" variant="secondary" data-testid="turn-end-commit-left" onClick={() => openSheet(sessionId, 'commit', messageId)}>{R.card.commit}</Button>
        </div>
      ) : null}
      {shipState && shipState.kind !== 'changed' ? (
        <div data-testid="turn-end-ship" data-ship={shipState.kind} className="flex min-h-control-sm min-w-0 items-center gap-2 type-meta text-muted-foreground">
          {shipState.glyph ? <CheckGlyph kind={shipState.glyph} /> : null}
          <Truncate data-testid="turn-end-ship-text" className={cn('flex-1 type-meta', failing && 'text-error-foreground')} text={shipState.text} />
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {shipState.kind === 'committed' && shipState.sha ? <UndoCommit sessionId={sessionId} sha={shipState.sha} /> : null}
            {failing ? <RerunLink sessionId={sessionId} /> : null}
            <ShipAction sessionId={sessionId} state={shipState} fixSends={ship.review?.fixSends ?? 0} />
          </span>
        </div>
      ) : null}
      {latest ? (
        <div className="empty:hidden">
          {failing ? <div className="pb-2"><WhatAgentGets sessionId={sessionId} /></div> : null}
          <FixStatus sessionId={sessionId} sentAt={ship.ui.fixSentAt} held={ship.review?.shipHold === true} tries={ship.review?.fixSends ?? 0} />
        </div>
      ) : null}
      {undoOpen && !undone ? <UndoTurn sessionId={sessionId} messageId={messageId} onClose={() => setUndoOpen(false)} /> : null}
      {sheetHere ? <div ref={sheetRef} className="empty:hidden"><ShipSheets sessionId={sessionId} fixSends={ship.review?.fixSends ?? 0} runIds={runIds} /></div> : null}
    </div>
  );
}
