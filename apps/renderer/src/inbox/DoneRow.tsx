// Red (danger) is only for Failed and High risk rows, each with a word and a shape.
import { HOME_PAGE } from '@idx/protocol/config-home';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, StatusGlyph, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { type DoneRow as Row, firstSentence } from './inboxModel';

const C = HOME_PAGE.copy;

/** Two lines: what ran and when it ended; what happened and how many files changed. Review opens the changes of that turn. */
export const DoneRow = memo(function DoneRow({ row, now, active }: { row: Row; now: number; active: boolean }) {
  const actions = useActions();
  const { result, session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const failed = result.outcome === 'failed';
  const said = firstSentence(result.spokenSummary) ?? C.noWrittenAnswer;
  const f = result.files;
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const open = (): void => void actions.openChat(row.projectId, session.id);
  const review = (): void => {
    void actions.openChat(row.projectId, session.id).then(() => { if (result.summaryId) actions.openDiff({ sessionId: session.id, messageId: result.summaryId }); });
  };
  return (
    <li ref={root} data-testid="inbox-done-row" data-session={session.id} data-outcome={result.outcome} data-unread={row.unread || undefined} data-active={active || undefined}
      className={cn('group/row flex h-13 min-w-0 items-center gap-2 rounded-md border px-2 transition-quick hover:bg-hover', active ? 'border-ring' : 'border-transparent')}>
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="flex min-w-0 items-center gap-2">
          {failed ? <span data-testid="row-failed" className="shrink-0 text-xs font-medium text-danger-text">{C.failed}</span> : <StatusGlyph kind="done" label="Done" />}
          <button type="button" data-testid="row-title" onClick={open} title={`${sessionLabel(session)}\n${placeOf(project)}`}
            className="flex min-w-0 items-center gap-2 text-left text-sm text-foreground focus-visible:outline-none focus-visible:underline">
            <Truncate text={sessionLabel(session)} className="min-w-0" />
            <CliMark session={session} surface="panel" />
          </button>
          {row.unread ? <span data-testid="row-unread" role="img" aria-label={C.unread} title={C.unread} className="size-2 shrink-0 rounded-full bg-foreground-strong" /> : null}
          <time className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground" dateTime={new Date(result.finishedAt).toISOString()} title={new Date(result.finishedAt).toLocaleString()}>{formatAge(Math.max(0, now - result.finishedAt))}</time>
        </div>
        <div className="flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
          <span data-testid="row-outcome" className="min-w-0 truncate" title={result.spokenSummary ?? undefined}>{said}</span>
          {f.count > 0 ? <span data-testid="row-files" className="shrink-0 tabular-nums">{C.files(f.count, f.add, f.del)}</span> : null}
        </div>
      </div>
      {f.count > 0 && result.summaryId ? <Button size="xs" variant="outline" data-testid="row-review" className="shrink-0" onClick={review}>{C.review}</Button> : null}
    </li>
  );
});
