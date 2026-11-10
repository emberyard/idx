// Red (danger) is only for Failed and High risk rows, each with a word and a shape.
import { HOME_PAGE } from '@idx/protocol/config-home';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, StatusGlyph, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { chipWord } from '../ship/model';
import { usePr } from '../ship/usePr';
import { type DoneRow as Row, firstSentence } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * Two lines: what ran and when it ended; what happened and how many files changed. ticket 1179: the glyph column always holds a glyph (a check, or the
 * red X of a failed chat; the word "Failed" is line 2's first word), so every title starts at one x; the age keeps one right edge; Review is a quiet
 * text action at the end of line 2 that shows on hover and focus, and at rest only on a row you have not looked at yet.
 */
export const DoneRow = memo(function DoneRow({ row, now, active }: { row: Row; now: number; active: boolean }) {
  const actions = useActions();
  const { result, session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const failed = result.outcome === 'failed';
  const said = firstSentence(result.spokenSummary) ?? C.noWrittenAnswer;
  const f = result.files;
  // ticket 1166: failing checks are told on this row (never counted in Needs you); read from the host's `pr` event, no call here.
  const prState = usePr(session.id, { ask: false });
  const prWord = prState.pr && prState.pr.state === 'OPEN' ? chipWord(prState.pr, prState.checks) : null;
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const open = (): void => void actions.openChat(row.projectId, session.id);
  const review = (): void => {
    void actions.openChat(row.projectId, session.id).then(() => { if (result.summaryId) actions.openDiff({ sessionId: session.id, messageId: result.summaryId }); });
  };
  const canReview = f.count > 0 && !!result.summaryId;
  return (
    <li ref={root} data-testid="inbox-done-row" data-session={session.id} data-outcome={result.outcome} data-unread={row.unread || undefined} data-active={active || undefined}
      className={cn('group/row flex h-14 min-w-0 flex-col justify-center pr-4 pl-5 transition-quick hover:bg-overlay-hover', active && 'bg-overlay-selected')}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={failed ? 'error' : 'done'} label={failed ? C.failed : 'Done'} /></span>
        <button type="button" data-testid="row-title" onClick={open} title={`${sessionLabel(session)}\n${placeOf(project)}`}
          className="flex min-w-0 items-center gap-2 text-left text-sm text-foreground focus-ring-inset">
          <Truncate text={sessionLabel(session)} className="min-w-0" />
          <CliMark session={session} surface="panel" />
        </button>
        {row.unread ? <span data-testid="row-unread" role="img" aria-label={C.unread} title={C.unread} className="size-2 shrink-0 rounded-full bg-foreground-strong" /> : null}
        <time className="ml-auto shrink-0 type-caption tabular-nums text-muted-foreground" dateTime={new Date(result.finishedAt).toISOString()} title={new Date(result.finishedAt).toLocaleString()}>{formatAge(Math.max(0, now - result.finishedAt))}</time>
      </div>
      <div className="flex min-w-0 items-center gap-2 pl-6 type-meta text-muted-foreground">
        {failed ? <span data-testid="row-failed" className="shrink-0 font-medium text-danger-text">{C.failed}</span> : null}
        {!failed && prWord?.glyph === 'fail' ? <span data-testid="row-checks-failing" className="shrink-0 font-medium text-error-foreground">{prWord.short}</span> : null}
        <span data-testid="row-outcome" className="min-w-0 truncate" title={result.spokenSummary ?? undefined}>{said}</span>
        {f.count > 0 ? <span data-testid="row-files" className="shrink-0 tabular-nums">{C.files(f.count, f.add, f.del)}</span> : null}
        {/* The slot is always there (Review shows on hover, focus, or while the row is unread), so nothing reflows. */}
        <span className="ml-auto flex shrink-0 items-center">
          {canReview ? <Button size="xs" variant="ghost-muted" data-testid="row-review" className={cn('-mr-2 transition-quick', !row.unread && 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100')} onClick={review}>{C.review}</Button> : null}
        </span>
      </div>
    </li>
  );
});
