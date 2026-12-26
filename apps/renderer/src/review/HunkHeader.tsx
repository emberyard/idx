import { PANES_ASK } from '@idx/protocol/config-panes';
import { REVIEW } from '@idx/protocol/config-review';
import { Check, ChevronDown, ChevronRight, Code, Ellipsis, MessageSquare, Trash2 } from 'lucide-react';
import { type ReactElement, useRef, useState } from 'react';
import { tildePath } from '../chat/paths';
import { cn } from '../lib/cn';
import { Button, IconButton, Tooltip, Truncate } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { useBody } from './ctx';
import { VIEW } from './config';
import { type FileModel, type HunkModel, onlyHunk, revertKeyOf } from './flatten';
import { UndoIcon, WarnIcon } from '../ui/icons';

const C = REVIEW.copy;

/** A, M, D or R with its word on hover. Add and delete take the diff tones (content palette); the rest is quiet. */
export function StatusLetter({ status }: { status: FileModel['status'] }) {
  const s = C.status[status];
  return (
    <Tooltip bare label={s.word}>
    <span aria-label={s.word} data-status={status}
      className={cn('type-caption inline-grid size-icon shrink-0 place-items-center', status === 'added' ? 'text-success-foreground' : status === 'deleted' ? 'text-diff-del' : 'text-muted-foreground')}>
      {s.letter}
    </span>
    </Tooltip>
  );
}

/** +a −b, tabular. A side that is zero is left out, so a row never reads "−0". */
export function Counts({ add, del }: { add: number; del: number }) {
  return (
    <span data-testid="diff-counts" className="type-caption inline-flex shrink-0 gap-1.5 font-normal tabular-nums">
      {add > 0 ? <span className="text-success-foreground">+{add}</span> : null}
      {del > 0 ? <span className="text-diff-del">−{del}</span> : null}
    </span>
  );
}

/**
 * The path as the transcript writes it: the name first and whole, the folder after it, dim. A renamed file reads `old → new`.
 * ticket 1247: the folder is relative to the project (a file outside it reads from `~`), and a long folder is cut at its start, so the part next to
 * the name stays readable; the whole path is the hover title.
 */
export function FileName({ fm, wrap = false, bare = false, strong = false }: { fm: FileModel; /** ticket 2018: a file header gives a long name a second line, never an ellipsis. */ wrap?: boolean; /** A narrow header leaves the folder to the hover text. */ bare?: boolean; /** ticket 2034: the name of a file header. */ strong?: boolean }) {
  const name = fm.path.slice(fm.path.lastIndexOf('/') + 1);
  const dir = tildePath(fm.path.slice(0, fm.path.lastIndexOf('/') + 1).replace(/\/$/, ''));
  if (fm.file.oldPath && !wrap) return <Truncate data-path="" text={C.renamedFrom(fm.file.oldPath, fm.path)} className="type-code-inline" />;
  return (
    <Tooltip bare label={tildePath(fm.path)}>
    <span data-path className="flex min-w-0 items-baseline gap-2" aria-description={tildePath(fm.path)}>
      <span className={cn('min-w-0 type-code-inline text-foreground', strong && 'font-bold', wrap ? 'line-clamp-2 break-all' : 'truncate')}>{fm.file.oldPath ? C.renamedFrom(fm.file.oldPath, fm.path) : name}</span>
      {dir && (strong || !bare) ? <span data-path-dir className="min-w-0 shrink-[2] truncate text-left type-meta text-subtle-foreground [direction:rtl]"><bdi>{dir}</bdi></span> : null}
    </span>
    </Tooltip>
  );
}

/** One slot of a header's action row. Fixed width, so labels change in place and nothing around them moves. */
const slotFor = (compact: boolean): string => (compact ? '' : 'min-w-24 justify-start');
/** "Mark reviewed" and "Reviewed" stand in one slot, wide enough for the longer. */
const markSlotFor = (compact: boolean): string => (compact ? '' : 'min-w-34 justify-start');
// ticket 1339: the kit reveal (styles.css): shown on hover or focus in the header, and on the keyboard cursor's hunk (`data-shown`).
const reveal = 'transition-quick';
const shownAt = (cursor: boolean | undefined) => ({ 'data-reveal': '', 'data-shown': cursor ? '' : undefined });
/** ticket 2018: a file header button that is an icon only says its name on hover. */
const named = (iconOnly: boolean, label: string, button: ReactElement<Record<string, unknown>>) => (iconOnly ? <Tooltip label={label}>{button}</Tooltip> : button);

export function FileHeader({ fm, collapsed, cursor, pinned = false }: { fm: FileModel; collapsed: boolean; cursor: boolean; pinned?: boolean }) {
  const b = useBody();
  const accepted = b.isFileAccepted(fm);
  // A file with one change has no row for it, so what its keys did (undone, or refused) shows here.
  const one = onlyHunk(fm);
  const revKey = b.reverted.has(fm.path) || !one || !b.reverted.has(revertKeyOf(fm.path, one.hash)) ? fm.path : revertKeyOf(fm.path, one.hash);
  const rev = b.reverted.get(revKey);
  const refused = b.refused.has(fm.path) || (!!one && b.refused.has(revertKeyOf(fm.path, one.hash)));
  const textual = fm.kind === 'text';
  const canAct = textual && !b.readOnly;
  const notMine = b.scope === 'commit' && b.chatFiles.size > 0 && !b.chatFiles.has(fm.path);
  const comments = b.fileCommentCount(fm.path);
  const confirming = b.confirming === fm.path;
  const compact = b.viewportW < VIEW.compactBelow;
  // ticket 2018: the hidden buttons keep their room, so nothing moves under the pointer; they are icons until the name has room beside their words.
  const iconOnly = b.viewportW < VIEW.fileLabelsFrom;
  const slot = slotFor(iconOnly);
  const lbl = (t: string): string | null => (iconOnly ? null : t);
  const deleteOnly = b.scope === 'commit' && fm.status === 'added';
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  // ticket 2006: deleting a file that is the person's own never sits one button from Mark reviewed: it is a red row in the file's menu.
  const canDelete = canAct && deleteOnly && !fm.file.found && !b.noRevert && !rev;
  // ticket 2018: in a narrow panel Ask is a row of the file's menu, so the file name has its room.
  const entries: MenuEntry[] = [
    ...(iconOnly ? [{ kind: 'item', id: 'ask', label: PANES_ASK.about, icon: MessageSquare, onSelect: () => b.act.askAbout(fm) } satisfies MenuEntry] : []),
    { kind: 'item', id: 'editor', label: REVIEW.copy.openInEditor, icon: Code, onSelect: () => b.act.openEditor(fm.path) },
    ...(canDelete ? [{ kind: 'item', id: 'delete', label: C.deleteFile, icon: Trash2, destructive: true, onSelect: () => b.act.revertFile(fm) } satisfies MenuEntry] : []),
  ];
  const counts = textual ? <Counts add={fm.file.add} del={fm.file.del} /> : null;
  return (
    <div data-testid="file-header" data-path-id={fm.path} data-cursor={cursor || undefined} data-accepted={accepted || undefined} data-pinned={pinned || undefined} data-target={b.targetPath === fm.path || undefined}
      data-reveal-group="" className={cn('group/head flex h-full min-w-0 items-center gap-2 border-t border-separator bg-background pl-4 pr-2', cursor && 'outline-2 -outline-offset-2 outline-focus', (accepted || rev) && 'text-muted-foreground')}>
      <button type="button" data-diff-header aria-expanded={!collapsed} aria-label={`${collapsed ? 'Open' : 'Fold'} ${fm.path}`} onClick={() => b.act.toggleFile(fm.path)}
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-sm text-left focus-ring-inset">
        <span className="inline-grid size-7 shrink-0 place-items-center">{collapsed ? <ChevronRight aria-hidden className="size-icon-sm text-muted-foreground" /> : <ChevronDown aria-hidden className="size-icon-sm text-muted-foreground" />}</span>
        {/* ticket 2034: a changed file needs no letter; added, deleted and renamed say so. */}
        {fm.status === 'modified' ? null : <StatusLetter status={fm.status} />}
        <FileName fm={fm} wrap bare={compact} strong />
        {notMine ? <span data-testid="not-from-chat" className="type-caption shrink-0 text-subtle-foreground">{C.notFromChat}</span> : null}
        {fm.generated ? <span className="type-caption shrink-0 text-subtle-foreground">Generated</span> : null}
        {fm.file.found ? <span data-testid="found-on-disk" aria-description={REVIEW.copy.foundOnDisk.why} className="type-caption shrink-0 text-subtle-foreground">{REVIEW.copy.foundOnDisk.word}</span> : null}
        {rev ? <span className="type-caption shrink-0 text-subtle-foreground">{C.reverted}</span> : null}
        {comments > 0 ? <span data-testid="file-comments" className="type-caption shrink-0 tabular-nums text-muted-foreground">{comments}</span> : null}
      </button>
      {canAct && !confirming ? null : counts}
      {confirming ? (
        <span role="alertdialog" aria-label={C.untrackedRevert} data-testid="untracked-confirm" className="flex items-center gap-2 type-meta text-foreground">
          <span>{C.untrackedRevert}</span>
          <Button size="sm" variant="ghost" onClick={b.act.cancelConfirm}>{REVIEW.copy.notNow}</Button>
          <Button size="sm" variant="secondary" data-testid="untracked-delete" onClick={() => b.act.confirmRevertFile(fm)}>Delete file</Button>
        </span>
      ) : canAct ? (
        <>
          {refused ? <RefusedNote /> : null}
          {named(iconOnly, accepted ? C.accepted : C.acceptFile,
            <Button size="sm" variant="quiet" aria-pressed={accepted} className={cn(markSlotFor(iconOnly), !accepted && reveal)} {...(!accepted ? shownAt(cursor) : {})} data-testid="file-accept" aria-label={`${accepted ? C.accepted : C.acceptFile} ${fm.path}`} onClick={() => b.act.acceptFile(fm)}>
              <Check />{lbl(accepted ? C.accepted : C.acceptFile)}
            </Button>,
          )}
          {counts}
          {fm.file.found || b.noRevert || canDelete ? null : rev ? (
            rev.undoToken ? named(iconOnly, C.undoRevert, <Button size="sm" variant="quiet" className={slot} data-testid="file-undo-revert" aria-label={`${C.undoRevert} ${fm.path}`} onClick={() => b.act.undoRevert(revKey)}><UndoIcon />{lbl(C.undoRevert)}</Button>) : <span className={cn(slot, 'inline-flex h-control-xs')} aria-hidden />
          ) : (
            named(iconOnly, C.revertFile, <Button size="sm" variant="quiet" className={slot} data-cursor={cursor || undefined} data-testid="file-revert" aria-label={`${C.revertFile} ${fm.path}`} onClick={() => b.act.revertFile(fm)}><UndoIcon />{lbl(C.revertFile)}</Button>)
          )}
        </>
      ) : null}
      {iconOnly ? null : (
        <Button size="sm" variant="quiet" className={reveal} {...shownAt(cursor)} data-testid="ask-agent" aria-label={PANES_ASK.about} onClick={() => b.act.askAbout(fm)}>
          <MessageSquare />{PANES_ASK.label}
        </Button>
      )}
      <IconButton ref={moreRef} label={C.fileMore(fm.path)} size="sm" variant="quiet" data-testid="file-more" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((o) => !o)}><Ellipsis /></IconButton>
      {more ? <DropdownMenu label={C.fileMore(fm.path)} entries={entries} anchorRef={moreRef} open onOpenChange={setMore} /> : null}
    </div>
  );
}

/** The reason a revert wrote nothing, and the way on (spec 3: in the hunk header). */
function RefusedNote() {
  const b = useBody();
  return (
    <span role="alert" data-testid="revert-refused" className="flex min-w-0 items-center gap-2 type-meta text-foreground">
      <WarnIcon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      <Truncate text={C.revertRefused} />
      {b.scope === 'turn' ? <Button size="sm" variant="secondary" data-testid="show-in-commit" className="shrink-0" onClick={b.act.showInCommit}>{C.showInSinceLastCommit}</Button> : null}
    </span>
  );
}

export function HunkHeader({ fm, hunk, accepted, reverted, cursor }: { fm: FileModel; hunk: HunkModel; accepted: boolean; reverted: boolean; cursor: boolean }) {
  const b = useBody();
  const key = revertKeyOf(fm.path, hunk.hash);
  const refused = b.refused.has(key);
  const off = b.readOnly || fm.kind !== 'text';
  const needWs = b.whitespaceHidden;
  const disabledHint = needWs ? C.needWhitespace : undefined;
  // ticket 1191: the hint is for a disabled button, so the kit tooltip sits on a wrapper (a disabled button takes no pointer).
  const hinted = (button: ReactElement<Record<string, unknown>>) => (disabledHint ? <Tooltip label={disabledHint}>{button}</Tooltip> : button);
  const label = `change ${hunk.index + 1} of ${fm.hunks.length}`;
  const compact = b.viewportW < VIEW.compactBelow;
  const slot = slotFor(compact);
  const lbl = (t: string): string | null => (compact ? null : t);
  // A file that is new since the last commit has no earlier copy: one change of it cannot be put back, only the whole file deleted (the file header says so).
  const wholeFileOnly = (b.scope === 'commit' && fm.status === 'added') || fm.file.found === true || b.noRevert === true;
  return (
    <div data-testid="hunk-header" data-hunk={hunk.hash} data-accepted={accepted || undefined} data-reverted={reverted || undefined} data-cursor={cursor || undefined}
      data-reveal-group="" className={cn('group/head flex h-full min-w-0 items-center gap-2 bg-well-raised pl-3 pr-2 type-meta text-well-muted', cursor && 'outline-2 -outline-offset-2 outline-focus', (accepted || reverted) && 'opacity-(--idx-effect-disabled-opacity)')}>
      <div style={{ width: b.viewportW }} className="sticky left-0 flex min-w-0 items-center gap-2 pr-2">
        {refused ? <RefusedNote /> : (
          <>
            <Tooltip bare label={hunk.header}>
              <span aria-description={hunk.header} className="shrink-0 tabular-nums text-muted-foreground">{`Change ${hunk.index + 1} of ${fm.hunks.length}`}</span>
            </Tooltip>
            {reverted ? <span className="type-caption shrink-0 text-subtle-foreground">{C.reverted}</span> : null}
          </>
        )}
        <span className="flex-1" />
        {off ? null : (
          <>
            {reverted ? (
              b.reverted.get(key)?.undoToken || b.reverted.get(fm.path)?.undoToken ? <Button size="sm" variant="quiet" className={slot} data-testid="hunk-undo-revert" aria-label={`${C.undoRevert} ${label} in ${fm.path}`} onClick={() => b.act.undoRevert(b.reverted.has(key) ? key : fm.path)}><UndoIcon />{lbl(C.undoRevert)}</Button> : <span className={cn(slot, 'inline-flex h-control-xs')} aria-hidden />
            ) : accepted || wholeFileOnly ? (
              <span className={cn(slot, 'inline-flex h-control-xs')} aria-hidden />
            ) : (
              hinted(<Button size="sm" variant="quiet" disabled={needWs} data-cursor={cursor || undefined} className={cn(slot, reveal)} {...shownAt(cursor)} data-testid="hunk-revert" aria-label={`${C.revert} ${label} in ${fm.path}`} aria-description={disabledHint}
                onClick={() => b.act.revertHunk(fm, hunk)}><UndoIcon />{lbl(C.revert)}</Button>)
            )}
            {reverted ? <span className={cn(markSlotFor(compact), 'inline-flex h-control-xs')} aria-hidden /> : hinted(
              <Button size="sm" variant="quiet" aria-pressed={accepted} disabled={needWs} data-cursor={cursor || undefined} className={cn(markSlotFor(compact), !accepted && reveal)} {...(!accepted ? shownAt(cursor) : {})} data-testid="hunk-accept"
                aria-label={`${accepted ? C.unaccept : C.accept} ${label} in ${fm.path}`} aria-description={disabledHint} onClick={() => b.act.acceptHunk(fm, hunk)}>
                <Check />{lbl(accepted ? C.accepted : C.accept)}
              </Button>
            )}
          </>
        )}
        <Button size="sm" variant="quiet" className={reveal} {...shownAt(cursor)} data-testid="ask-agent" aria-label={PANES_ASK.about} onClick={() => b.act.askAbout(fm, hunk)}>
          <MessageSquare />{lbl(PANES_ASK.label)}
        </Button>
      </div>
    </div>
  );
}
