import { TURN_ACTUALS, WORK_ROW } from '#config';
import { memo, type ReactNode, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatDuration, formatUsd } from '../lib/format';
import { Button, FoldChevron, Tooltip, useFold } from '../ui';
import { useFindHidden } from '../ui/findReveal';
import type { TurnFoldItem } from './calmTurns';
import { OpenTurnContext, QuietFailuresContext, useFoldDefault } from './detailLevel';
import type { QuietItem } from './longChat';
import { ToolImages } from './ToolStep';
import { TurnAuthor } from './TurnAuthor';
import { TurnFooter } from './TurnFooter';
import { useMetered } from './usage';
import { Entry } from './WorkRow';

/** The words a closed fold hides, so Find still opens it. */
const hiddenText = (item: TurnFoldItem): string => {
  const seen = new Set(item.inView);
  return item.rows.flatMap((r) => (r.kind === 'text' ? [r.text] : r.kind === 'work' ? r.entries.filter((e) => !seen.has(e)).map((e) => (e.kind === 'tool' ? e.call.output ?? '' : e.text)) : [])).join('\n');
};

/**
 * ticket 1877: the one line of a turn. Finished: "Worked for 2m 14s · 9 steps · 1 failed". Running: the live line with the steps so far as
 * a toggle at its end. Open (by hand, or at a Detail level that opens steps) it shows every row the turn had, in order.
 */
function CalmTurnImpl({ item, sessionId, live, row, reveal = false, onRevealed }: {
  item: TurnFoldItem; sessionId: string; /** The running turn's live line. */ live?: ReactNode; row: (r: QuietItem) => ReactNode;
  /** A jump (search, a link) points at a row inside: open, then say so. */
  reveal?: boolean; onRevealed?: (() => void) | undefined;
}) {
  const fold = useFold(item.id, useFoldDefault('work'));
  const ref = useRef<HTMLDivElement>(null);
  const metered = useMetered(sessionId);
  useFindHidden(ref, !fold.open, () => hiddenText(item), () => { if (!fold.open) fold.toggle(); });
  useEffect(() => {
    if (!reveal) return;
    if (!fold.open) fold.toggle();
    else onRevealed?.();
  }, [reveal, fold, onRevealed]);
  const steps = item.steps > 0 ? WORK_ROW.verbs.steps(item.steps) : '';
  const cost = metered && item.costUsd !== undefined && item.costUsd > 0 ? `≈ ${formatUsd(item.costUsd)}` : null;
  const exp = item.expected;
  // The red always comes with its word ("1 Failed"), and the step itself is listed below with its cross.
  const failed = item.failed > 0 ? <span data-failed-count className="text-danger-text">{` \u00b7 ${WORK_ROW.failed(item.failed)}`}</span> : null;
  const expectedTitle = exp ? (exp.live ? TURN_ACTUALS.expected.titleLive(exp.label) : TURN_ACTUALS.expected.title(exp.label, formatDuration(exp.actualMs), exp.over)) : '';
  const button = (
    <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} data-turn-fold={item.running ? 'live' : 'done'} className={cn('type-ui -mx-2 min-w-0 max-w-full justify-start gap-1.5 self-start text-muted-foreground', item.running ? 'shrink-0' : 'shrink')}>
      <span data-work-label className="min-w-0 truncate">
        {item.running ? (steps || WORK_ROW.thought) : (
          <>
            {item.thoughtOnly ? WORK_ROW.thought : item.ms !== null ? WORK_ROW.workedFor : WORK_ROW.worked}
            {item.ms !== null && item.ms > 0 ? <span data-work-time className="tabular-nums">{` ${formatDuration(item.ms)}`}</span> : null}
            {steps ? ` \u00b7 ${steps}` : null}
          </>
        )}
        {failed}
        {cost && !item.running ? <span data-turn-cost>{` \u00b7 ${cost}`}</span> : null}
        {item.modelNote ? <span data-model-moved>{` \u00b7 ${item.modelNote}`}</span> : null}
      </span>
      {exp ? (
        <Tooltip label={expectedTitle}>
          <span data-expected={exp.live ? 'running' : exp.over ? 'over' : 'within'} aria-description={expectedTitle} className="shrink-0">
            {`\u00b7 ${TURN_ACTUALS.expected.note(exp.label)}${exp.over ? ` (${TURN_ACTUALS.expected.over})` : ''}`}
          </span>
        </Tooltip>
      ) : null}
      <FoldChevron open={fold.open} />
    </Button>
  );
  const body = fold.open
    ? <OpenTurnContext.Provider value><div {...fold.panelProps} data-turn-steps className="flex flex-col gap-3">{item.rows.map((r) => <div key={r.id} data-inner-row={r.id}>{row(r)}</div>)}</div></OpenTurnContext.Provider>
    : (
      <>
        {item.inView.length > 0 ? <QuietFailuresContext.Provider value><div data-turn-in-view className="-mx-2 flex flex-col">{item.inView.map((e, i) => <Entry key={e.kind === 'tool' ? e.call.id : i} entry={e} />)}</div></QuietFailuresContext.Provider> : null}
        {item.pictures.map((call) => <ToolImages key={call.id} call={call} className="ml-0" />)}
      </>
    );
  return (
    <div ref={ref} data-turn className="flex min-w-0 flex-col gap-2">
      {item.lead ? <TurnAuthor sessionId={sessionId} lead={item.lead} /> : null}
      {item.running ? (
        <>
          {body}
          <div className="flex min-w-0 items-center gap-1.5 type-ui text-muted-foreground [&_[data-testid=live-status]]:mt-0">{live ? <div className="peer min-w-0 empty:hidden">{live}</div> : null}{live && item.steps > 0 ? <span aria-hidden className="peer-empty:hidden">{'\u00b7'}</span> : null}{item.steps > 0 ? button : null}</div>
        </>
      ) : <>{button}{body}</>}
      {item.footer ? <TurnFooter sessionId={sessionId} usage={item.footer} omitTime={item.ms !== null} className="block py-1" /> : null}
    </div>
  );
}

/** Memoised: a finished turn is not drawn again while a later reply streams. */
export const CalmTurn = memo(CalmTurnImpl);
