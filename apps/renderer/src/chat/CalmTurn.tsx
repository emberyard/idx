import { WORK_ROW } from '#config';
import { type ReactNode, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { Button, FoldChevron, useFold } from '../ui';
import { useFindHidden } from '../ui/findReveal';
import type { TurnFoldItem } from './calmTurns';
import { QuietFailuresContext, useFoldDefault } from './detailLevel';
import type { QuietItem } from './longChat';
import { TurnAuthor } from './TurnAuthor';
import { Entry } from './WorkRow';

/** The words a closed fold hides, so Find still opens it. */
const hiddenText = (rows: readonly QuietItem[]): string => rows.flatMap((r) => (r.kind === 'text' ? [r.text] : r.kind === 'work' ? r.entries.map((e) => (e.kind === 'tool' ? e.call.output ?? '' : e.text)) : [])).join('\n');

/**
 * ticket 1877 (prototype): the one line of a turn. Finished: "Worked for 2m 14s · 1 failed" above the answer. Running: the live line with the
 * steps so far as a toggle at its end. Open (or at a Detail level that opens steps) it shows every row the turn had, in order.
 */
export function CalmTurn({ item, sessionId, live, row }: { item: TurnFoldItem; sessionId: string; /** The running turn's live line. */ live?: ReactNode; row: (r: QuietItem) => ReactNode }) {
  const fold = useFold(item.id, useFoldDefault('work'));
  const ref = useRef<HTMLDivElement>(null);
  useFindHidden(ref, !fold.open, () => hiddenText(item.rows), () => { if (!fold.open) fold.toggle(); });
  const figures = (
    <>
      {item.failed > 0 ? <span data-failed-count className="text-danger-text">{` \u00b7 ${WORK_ROW.failed(item.failed)}`}</span> : null}
    </>
  );
  const button = (
    <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} data-turn-fold={item.live ? 'live' : 'done'} className={cn('type-meta min-w-0 shrink-0 justify-start gap-1.5 text-subtle-foreground', !item.live && '-mx-2')}>
      <span className="min-w-0 truncate">
        {item.live ? WORK_ROW.verbs.steps(item.steps) : (
          <>{item.ms !== null ? WORK_ROW.workedFor : WORK_ROW.worked}{item.ms !== null ? <span className="font-medium tabular-nums text-muted-foreground">{` ${formatDuration(item.ms)}`}</span> : null}{` \u00b7 ${WORK_ROW.verbs.steps(item.steps)}`}</>
        )}
        {figures}
      </span>
      <FoldChevron open={fold.open} />
    </Button>
  );
  const body = fold.open
    ? <div {...fold.panelProps} data-turn-steps className="flex flex-col gap-3">{item.rows.map((r) => <div key={r.id}>{row(r)}</div>)}</div>
    : item.failures.length > 0 ? <QuietFailuresContext.Provider value><div data-turn-failures className="-mx-2 flex flex-col">{item.failures.map((e, i) => <Entry key={i} entry={e} />)}</div></QuietFailuresContext.Provider> : null;
  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-2">
      {item.lead ? <TurnAuthor sessionId={sessionId} lead={item.lead} /> : null}
      {item.live ? (
        <>
          {body}
          <div className="flex min-w-0 items-center gap-2 [&_[data-testid=live-status]]:mt-0"><div className="min-w-0 empty:hidden">{live}</div>{item.steps > 0 ? button : null}</div>
        </>
      ) : <>{button}{body}</>}
    </div>
  );
}
