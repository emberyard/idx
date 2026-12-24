import { useCardShown } from './useCardShown';
import { CHANGED_FILES, FILE_OPEN, SNAPSHOTS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { Check, FileDiff, PanelRight } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { OpenChip } from '../details/OpenChip';
import { fileMenu } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { useFileMenu } from '../files/useFileMenu';
import { cn } from '../lib/cn';
import { plural } from '../lib/format';
import { CheckGlyph } from '../ship/CheckGlyph';
import { DiffCounts } from '../ship/DiffCounts';
import { headKind } from '../ship/model';
import { failingRunIds, FixStatus, RerunLink, ShipAction, ShipSheets, UndoCommit, useShipRun, useShipState, WhatAgentGets } from '../ship/ShipParts';
import { markUndone, openSheet, useHasShipBar } from '../ship/shipStore';
import { UndoTurn } from '../ship/UndoTurn';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Card, FileIcon, FOLD_HEADER, FoldChevron, toast, Tooltip, Truncate, useFold, Reveal } from '../ui';
import { fileParts, isInsideProject, projectRelative } from './paths';
import type { ChangedFile } from './timeline';

const C = REVIEW.copy;

/** A commit took this file when the recorded path is this file, not merely a name that also appears at the end of another path. */
export function fileWasCommitted(taken: readonly string[] | null, rel: string, abs: string): boolean {
  return taken !== null && taken.some((p) => p === rel || p === abs);
}
const STATUS_TONE = { added: 'text-success-foreground', modified: 'text-muted-foreground', deleted: 'text-diff-del', renamed: 'text-muted-foreground' } as const;

/** A file as the card shows it. The host may add the status letter and a reverted mark; the card claims neither when it was not given them. */
export type CardFile = ChangedFile & { status?: 'added' | 'modified' | 'deleted' | 'renamed'; reverted?: boolean };

const Counts = DiffCounts;

/** One changed file, 28 high: status letter, name (never cut), folder (dim), counts; the open-in-panel icon shows on hover and never takes room. */
export function ChangedRow({ file: f, rel, sessionId, messageId, diffAvailable, reverted, commit = null, showCounts = true }: { showCounts?: boolean; file: CardFile; rel: string; sessionId: string; messageId: string; diffAvailable: boolean; reverted: boolean; /** The short hash of the commit that took this file (the card's own commit, from this window). */ commit?: string | null }) {
  const actions = useActions();
  const deps = useFileDeps({ chat: sessionId });
  const menu = useFileMenu<HTMLLIElement>(() => fileMenu(deps, { abs: f.path }, diffAvailable
    ? [{ kind: 'item', id: 'file-open-diff', label: C.openDiff, icon: FileDiff, onSelect: () => actions.openDiff({ sessionId, messageId, path: rel }) }] : []), rel);
  const row = 'flex h-control-xs w-full items-center gap-2 type-code';
  const { name, dir } = fileParts(rel, CHANGED_FILES.elide);
  const letter = f.status ? C.status[f.status] : null;
  const word = letter?.word ?? '';
  const status = (
    <span data-testid="card-file-status" className={cn('w-3 shrink-0 text-center text-xs', f.status ? STATUS_TONE[f.status] : '')} {...(word && word !== (letter?.letter ?? '') ? { 'aria-description': word } : {})}>{letter?.letter ?? ''}</span>
  );
  const body = (
    <>
      {word ? <Tooltip label={word} className="shrink-0">{status}</Tooltip> : status}
      <FileIcon name={name} />
      <Truncate text={name} full={name === f.path ? undefined : f.path} className={cn('max-w-[70%] shrink-0 text-left', reverted ? 'text-muted-foreground' : 'text-foreground')} />
      <Truncate text={dir} full={dir === f.path ? undefined : f.path} data-changed-dir className="flex-1 text-left font-sans type-meta text-subtle-foreground" />
      {f.found || f.shared ? <Tooltip label={(f.shared ? REVIEW.copy.changedInFolder : REVIEW.copy.foundOnDisk).why} className="shrink-0"><span data-testid="card-file-found" className="font-sans type-caption text-muted-foreground">{(f.shared ? REVIEW.copy.changedInFolder : REVIEW.copy.foundOnDisk).word}</span></Tooltip> : null}
      {reverted ? <span data-testid="card-file-reverted" className="shrink-0 font-sans type-caption text-muted-foreground">{C.card.revertedWord}</span> : null}
      {commit ? <span data-testid="card-file-committed" className="inline-flex shrink-0 items-center gap-1 font-sans type-caption text-muted-foreground"><Check aria-hidden className="size-icon-sm" />{commit}</span> : null}
      {showCounts ? <Counts add={f.add} del={f.del} /> : null}
    </>
  );
  return (
    <li data-reveal-group="" ref={menu.ref} data-changed-file={rel} data-reverted={reverted || undefined} className="group/row relative flex items-center" onContextMenu={menu.onContextMenu}>
      <div className="min-w-0 flex-1">
        {diffAvailable ? (
          <Button variant="quiet" size="sm" aria-label={`${C.openDiff}: ${rel}`} onClick={() => actions.openDiff({ sessionId, messageId, path: rel })}
            className="w-full justify-start gap-2 font-normal type-code text-foreground">
            {body}
          </Button>
        ) : <div className={`${row} px-2`}>{body}</div>}
      </div>
      <Reveal className="absolute top-1/2 right-1 -translate-y-1/2"><OpenChip item={{ kind: 'file', id: f.path }} label={FILE_OPEN.copy.chipTitle(rel)} className="w-control-xs bg-card px-0"><PanelRight aria-hidden /></OpenChip></Reveal>
      {menu.menu}
    </li>
  );
}

/** The newest turn-end card of the chat: only it shows the ship row (the ship state belongs to the chat, not to a turn). */
function useIsLatest(sessionId: string, messageId: string, override: boolean | undefined): boolean {
  const newest = useIdx((s) => {
    const msgs = s.messages[sessionId];
    if (!msgs) return null;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]!.parts.some((p) => p.type === 'files_changed')) return msgs[i]!.id;
    return null;
  });
  return override ?? (newest === null || newest === messageId);
}

export interface TurnEndCardProps {
  sessionId: string;
  messageId: string;
  files: CardFile[];
  diffAvailable: boolean;
  /** The host read the files from the shadow store (a CLI that reports none): the card says nothing different, the data is the same. */
  source?: 'cli' | 'snapshot' | undefined;
  /** This CLI reported no edits and snapshots cannot say either. */
  unknownEdits?: boolean | undefined;
  /** Tests and the transcript can pin it; absent = the newest `files_changed` message of the chat. */
  latest?: boolean | undefined;
  enter?: boolean | undefined;
  /** Ticket 1798: the files and Undo live in the answer's result block; this card draws only the commit and pull request line (and what was left out of a commit). */
  lean?: boolean | undefined;
}

/**
 * ticket 1166 (lane E, spec 2): the turn-end card. What this turn changed, the way to review it and take it back (Undo left of Review, Review rightmost,
 * fixed slots) and, on the newest card only, where the work is now: uncommitted, committed, pushed, a pull request and how its checks are, with ONE
 * action in the rightmost slot. It never claims a number it was not given: counts come from the `files_changed` part, the ship row from git and the
 * `pr` event. `data-state` is the ship state of the newest card (committed, pr-failing, …) and otherwise the head's (changed, large, …).
 */
export function TurnEndCard({ sessionId, messageId, files, diffAvailable, source, unknownEdits = false, latest: latestProp, enter = false, lean = false }: TurnEndCardProps) {
  const actions = useActions();
  const client = useClient();
  const latest = useIsLatest(sessionId, messageId, latestProp);
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const snaps = useLab(SNAPSHOTS.labId).allows({ projectId });
  const ship = useShipState(sessionId, { ask: latest });
  const barOnScreen = useHasShipBar(sessionId);
  const cardShown = useCardShown(sessionId);
  const [undoOpen, setUndoOpen] = useState(false);
  // A sheet opened from the menu, the palette or the header is not left below the fold.
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ship.ui.sheet !== null) sheetRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, [ship.ui.sheet]);

  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  const rootSet = new Set(ship.ui.reverted[messageId] ?? []);
  const revertedAt = (f: CardFile, rel: string): boolean => f.reverted === true || rootSet.has(rel) || rootSet.has(f.path);
  const isOutside = (f: CardFile): boolean => root !== '' && !isInsideProject(root, f.path);
  const inside = files.filter((f) => !isOutside(f));
  const outside = files.filter(isOutside);
  const undone = ship.ui.undone[messageId] ?? null;
  const reverted = files.filter((f) => revertedAt(f, projectRelative(root, f.path))).length;
  const unknown = unknownEdits;
  const head = headKind({ files: files.length, lines: add + del, reverted, undone: undone !== null, unknown });
  const shipState = latest && !unknown && undone === null ? ship.state : null;
  const dataState = shipState?.kind ?? head;

  // Accept stages a change: the card counts the files with something accepted (read again from the host after every Accept, so it updates at once).
  const marks = latest ? ship.review?.accepted ?? [] : [];
  const marked = (rel: string, abs: string): boolean => marks.some((m) => m.path === rel || m.path === abs);
  const acceptedFiles = files.filter((f) => marked(projectRelative(root, f.path), f.path)).length;
  // After a partial commit: which files that commit took (with its hash), and the ones it left out.
  const taken = latest ? ship.ui.committedPaths : null;
  const inCommit = (rel: string, abs: string): boolean => fileWasCommitted(taken, rel, abs);
  const commitSha = ship.ui.committed?.sha.slice(0, 7) ?? null;
  const left = taken !== null && (shipState?.kind === 'committed' || shipState?.kind === 'changed' || shipState?.kind === 'pushed') ? files.filter((f) => !inCommit(projectRelative(root, f.path), f.path) && !revertedAt(f, projectRelative(root, f.path))) : [];
  const row = (f: CardFile) => { const rel = projectRelative(root, f.path); return <ChangedRow key={f.path} showCounts={files.length > 1} file={f} rel={rel} sessionId={sessionId} messageId={messageId} diffAvailable={diffAvailable} reverted={revertedAt(f, rel)} commit={inCommit(rel, f.path) ? commitSha : null} />; };
  // A big turn lists the first few files and one line for the rest (remembered per chat like every fold); a Large change opens folded.
  const all = useFold(`${messageId}:files`, false);
  const cap = head === 'large' ? 0 : CHANGED_FILES.shown;
  const hidden = all.open ? 0 : Math.max(0, files.length - cap);
  const shownInside = hidden ? inside.slice(0, cap) : inside;
  const shownOutside = hidden ? outside.slice(0, Math.max(0, cap - inside.length)) : outside;

  const review = (): void => actions.openDiff({ sessionId, messageId });
  const run = useShipRun(sessionId, shipState, ship.review?.fixSends ?? 0);
  const undoTitle = working ? SNAPSHOTS.copy.working : undefined;
  const key = (e: KeyboardEvent<HTMLElement>): void => {
    // Only while the card itself has focus (Tab or a click): never moved here by the app, never while typing in a field inside it.
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'r' || k === 'enter') { e.preventDefault(); if (unknown) review(); else if (undone) undoTheUndo(); else review(); }
    else if (k === 'u' && snaps && !working && !unknown && !undone) { e.preventDefault(); setUndoOpen(true); }
    else if (k === 'c' && run) { e.preventDefault(); run(); }
  };
  const undoTheUndo = (): void => {
    if (!undone?.undoId) { markUndone(sessionId, messageId, null); return; }
    void client.call('session.snapshotUndo', { sessionId, messageId, undoId: undone.undoId }).then(() => markUndone(sessionId, messageId, null), (e: unknown) => toast({ title: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };

  const headText = unknown ? C.card.unknownEdits : undone ? C.card.undone(undone.files) : reverted > 0 ? C.card.partlyReverted(files.length, reverted) : C.card.files(files.length);
  const failing = shipState?.kind === 'pr-failing';
  const runIds = failingRunIds(ship.checks);

  // No files and nothing unknown: no card, the turn footer is unchanged.
  if (files.length === 0 && !unknown) return null;
  // ticket 1918: uncommitted work and its Commit stand in the answer's result block; this row is only for what comes after.
  if (lean && (!shipState || (shipState.kind === 'changed' && ship.ui.sheet === null)) && left.length === 0) return null;
  // ticket 1877: the summary card holds the state and Commit; this row comes back while its sheet is open, or when checks fail.
  if (lean && cardShown && left.length === 0 && !failing && ship.ui.sheet === null) return null;
  const undoButton = (
    <Button size="sm" variant="quiet" data-testid="turn-end-undo" data-slot="undo" disabled={working} aria-expanded={undoOpen} {...(undoTitle ? { 'aria-description': undoTitle } : {})}
      onClick={() => setUndoOpen((v) => !v)}>{C.card.discard}</Button>
  );
  return (
    <Card shape="transcript" padded={false} role="region" aria-label="Changed files" tabIndex={0} onKeyDown={key} data-testid="turn-end-card" data-state={dataState} data-head={head} data-latest={latest || undefined}
      data-session={sessionId} className={cn('focus-ring', enter && 'animate-message-in')}>
      {lean ? null : <header className="group/files flex min-h-control flex-wrap items-center gap-x-2 gap-y-1 px-3 py-0.5 text-sm text-muted-foreground">
        <span data-testid="turn-end-head" className="min-w-0 truncate font-medium text-foreground">{headText}</span>
        {head === 'large' ? <span data-testid="turn-end-large" className="shrink-0 type-caption text-muted-foreground">{C.card.large}</span> : null}
        <span data-testid="turn-end-actions" className="ml-auto flex shrink-0 items-center gap-2">
          {!unknown && !undone && acceptedFiles > 0 ? <span data-testid="turn-end-accepted" className="type-caption text-muted-foreground">{C.card.accepted(acceptedFiles)}</span> : null}
          {!unknown && !undone ? <Counts add={add} del={del} scope={CHANGED_FILES.thisTurn} /> : null}
          {/* R2 lift 10: one Undo. Once the turn is committed the ship row's "Undo commit" is the one; before that this "Undo" discards the reply's changes. */}
          {!unknown && !undone && snaps && !(shipState?.kind === 'committed' && shipState.sha) ? (undoTitle ? <Tooltip label={undoTitle}>{undoButton}</Tooltip> : undoButton) : null}
          {unknown ? (
            <Button size="sm" variant="secondary" data-testid="turn-end-review" data-slot="review" onClick={review}>{C.card.showUncommitted}</Button>
          ) : undone ? (
            <Button size="sm" variant="secondary" data-testid="turn-end-review" data-slot="review" onClick={undoTheUndo}>{C.card.undoTheUndo}</Button>
          ) : (
            <Button size="sm" variant="secondary" data-testid="turn-end-review" data-slot="review" onClick={review}>{diffAvailable ? C.openDiff : C.review}</Button>
          )}
        </span>
      </header>}
      {!lean && files.length > 0 && !unknown ? (
        <ul className="px-1 pb-2">
          {shownInside.map(row)}
          {shownOutside.length > 0 ? <li role="presentation" data-outside className="px-2 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{CHANGED_FILES.outside}</li> : null}
          {shownOutside.map(row)}
          {files.length > cap ? (
            <li role="presentation">
              <Button look="text" variant="quiet" size="sm" {...all.buttonProps} data-files-more className="w-full justify-start gap-1.5">
                <FoldChevron open={all.open} />
                <span>{all.open ? CHANGED_FILES.less : CHANGED_FILES.more(files.length - cap)}</span>
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {left.length > 0 ? (
        <div data-testid="turn-end-left" className="flex h-control min-w-0 items-center gap-2 border-t border-border px-3 type-meta text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{C.card.notCommitted(left.length)}</span>
          <Button size="sm" variant="quiet" data-testid="turn-end-commit-left" onClick={() => openSheet(sessionId, 'commit')}>{C.card.commit}</Button>
        </div>
      ) : null}
      {shipState ? (
        <div data-testid="turn-end-ship" data-ship={shipState.kind} className="flex h-control min-w-0 items-center gap-2 border-t border-border px-3 type-meta text-muted-foreground">
          {shipState.glyph ? <CheckGlyph kind={shipState.glyph} /> : null}
          <Truncate data-testid="turn-end-ship-text" className={cn('flex-1 type-meta', shipState.kind === 'pr-failing' && 'text-error-foreground')} text={shipState.text} />
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {shipState.kind === 'committed' && shipState.sha ? <UndoCommit sessionId={sessionId} sha={shipState.sha} /> : null}
            {failing ? <RerunLink sessionId={sessionId} /> : null}
            <ShipAction sessionId={sessionId} state={shipState} fixSends={ship.review?.fixSends ?? 0} />
          </span>
        </div>
      ) : null}
      {latest ? (
        <div className="px-3 pb-2 empty:hidden">
          {failing ? <div className="pb-2"><WhatAgentGets sessionId={sessionId} /></div> : null}
          <FixStatus sessionId={sessionId} sentAt={ship.ui.fixSentAt} held={ship.review?.shipHold === true} tries={ship.review?.fixSends ?? 0} />
        </div>
      ) : null}
      {undoOpen ? <div className="px-3 pb-3"><UndoTurn sessionId={sessionId} messageId={messageId} onClose={() => setUndoOpen(false)} /></div> : null}
      {latest && !barOnScreen ? <div ref={sheetRef} className="px-3 pb-3 empty:hidden"><ShipSheets sessionId={sessionId} fixSends={ship.review?.fixSends ?? 0} runIds={runIds} /></div> : null}
    </Card>
  );
}
