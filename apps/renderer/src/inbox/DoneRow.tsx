// Red (danger) is only for Failed and High risk rows, each with a word and a shape.
import { HOME_PAGE } from '@idx/protocol/config-home';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge, plainWhen } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, Row, StatusGlyph, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';
import { chipWord } from '../ship/model';
import { usePr } from '../ship/usePr';
import { type DoneRow as DoneModel, firstSentence } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * Two lines: what ran and when it ended; what happened and how many files changed. ticket 1179: the glyph column always holds a glyph (a check, or the
 * red X of a failed chat; the word "Failed" is line 2's first word), so every title starts at one x; the age keeps one right edge; Review is a quiet
 * text action at the end of line 2 that shows on hover and focus, and at rest only on a row you have not looked at yet.
 */
export const DoneRow = memo(function DoneRow({ row, now, active }: { row: DoneModel; now: number; active: boolean }) {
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
    <li data-reveal-group="" ref={root} data-testid="inbox-done-row" data-session={session.id} data-outcome={result.outcome} data-unread={row.unread || undefined} data-active={active || undefined} className="group/row">
      <Row variant="list" size="sm" selected={active} onClick={open} title={sessionLabel(session)} leading={<StatusGlyph kind={failed ? 'error' : 'done'} label={failed ? C.failed : 'Done'} />}
        controlProps={{ 'data-testid': 'row-title', 'aria-description': placeOf(project) }}
        meta={
          <span className="flex items-center gap-2">
            <CliMark session={session} surface="panel" />
            {row.unread ? <Tooltip bare label={C.unread}><span data-testid="row-unread" role="img" aria-label={C.unread} className="size-1.5 shrink-0 rounded-full bg-ok" /></Tooltip> : null}
            <Tooltip bare label={plainWhen(result.finishedAt, now)}><time className="type-caption tabular-nums text-muted-foreground" dateTime={new Date(result.finishedAt).toISOString()} aria-description={plainWhen(result.finishedAt, now)}>{formatAge(Math.max(0, now - result.finishedAt))}</time></Tooltip>
          </span>
        }>
      <div className="flex min-w-0 items-center gap-2 pr-2 pb-1 pl-8 type-meta text-muted-foreground">
        {failed ? <span data-testid="row-failed" className="shrink-0 font-medium text-danger-text">{C.failed}</span> : null}
        {!failed && prWord?.glyph === 'fail' ? <span data-testid="row-checks-failing" className="shrink-0 font-medium text-error-foreground">{prWord.short}</span> : null}
        <Tooltip bare label={result.spokenSummary ?? ''}><span data-testid="row-outcome" className="min-w-0 truncate" aria-description={result.spokenSummary && result.spokenSummary !== said ? result.spokenSummary : undefined}>{said}</span></Tooltip>
        {f.count > 0 ? <span data-testid="row-files" className="shrink-0 tabular-nums">{C.files(f.count, f.add, f.del)}</span> : null}
        {/* The slot is always there (Review shows on hover, focus, or while the row is unread), so nothing reflows. */}
        <span className="ml-auto flex shrink-0 items-center">
          {canReview ? <Button size="xs" variant="quiet" data-testid="row-review" data-reveal="" data-shown={row.unread ? '' : undefined} className="-mr-2 transition-quick" onClick={review}>{C.review}</Button> : null}
        </span>
      </div>
      </Row>
    </li>
  );
});
