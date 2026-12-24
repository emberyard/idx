import { CHANGED_FILES, FILE_OPEN } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { Check, FileDiff, PanelRight } from 'lucide-react';
import { OpenChip } from '../details/OpenChip';
import { fileMenu } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { useFileMenu } from '../files/useFileMenu';
import { cn } from '../lib/cn';
import { DiffCounts } from '../ship/DiffCounts';
import { useActions } from '../store/context';
import { Button, FileIcon, Tooltip, Truncate, Reveal } from '../ui';
import { fileParts } from './paths';
import type { ChangedFile } from './timeline';

const C = REVIEW.copy;

/** A commit took this file when the recorded path is this file, not merely a name that also appears at the end of another path. */
export function fileWasCommitted(taken: readonly string[] | null, rel: string, abs: string): boolean {
  return taken !== null && taken.some((p) => p === rel || p === abs);
}
const STATUS_TONE = { added: 'text-success-foreground', modified: 'text-muted-foreground', deleted: 'text-diff-del', renamed: 'text-muted-foreground' } as const;

/** A file as the result block shows it. The host may add the status letter and a reverted mark; the card claims neither when it was not given them. */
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
