import { TURN_ACTUALS, WORK_ROW } from '#config';
import { memo, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatDuration, formatUsd } from '../lib/format';
import { Button, FoldChevron, Tooltip, useFold } from '../ui';
import { useFindHidden } from '../ui/findReveal';
import type { TurnFoldItem } from './calmTurns';
import { OpenTurnContext, QuietFailuresContext, useFoldDefault } from './detailLevel';
import type { QuietItem } from './longChat';
import { foundText, ToolImages } from './ToolStep';
import { StepsOpenContext, TurnStepsContext } from './LiveStatusLine';
import { TurnAuthor } from './TurnAuthor';
import { useMetered } from './usage';
import { scrollParent } from './useHistoryPaging';
import { Entry } from './WorkRow';

/** The words a closed fold hides, so Find still opens it. */
const hiddenText = (item: TurnFoldItem): string => {
  const seen = new Set(item.inView);
  return item.rows.flatMap((r) => (r.kind === 'text' ? [r.text] : r.kind === 'work' ? r.entries.filter((e) => !seen.has(e)).map((e) => (e.kind === 'tool' ? foundText(e.call) : e.text)) : [])).join('\n');
};

/**
 * ticket 1877: the one line of a turn. Finished: "Worked 2m 14s · 9 steps · 1 failed" (cost, model and what was expected on hover). Running: the live line with the steps so far as
 * a toggle at its end. Open (by hand, or at a Detail level that opens steps) it shows every row the turn had, in order.
 */
function CalmTurnImpl({ item, sessionId, live, row, reveal = false, onRevealed }: {
  item: TurnFoldItem; sessionId: string; /** The running turn's live line. */ live?: ReactNode; row: (r: QuietItem) => ReactNode;
  /** A jump (search, a link) points at a row inside: open, then say so. */
  reveal?: boolean; onRevealed?: (() => void) | undefined;
}) {
  const fold = useFold(item.id, useFoldDefault('work'));
  const ref = useRef<HTMLDivElement>(null);
  const closedByLine = useRef(false); // this turn's own line was pressed to close it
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
  // ticket 1940: cost, model and what the agent expected are on hover; the line only says "over" when it ran well past that.
  const expectedTitle = exp ? (exp.live ? TURN_ACTUALS.expected.titleLive(exp.label) : TURN_ACTUALS.expected.title(exp.label, formatDuration(exp.actualMs), exp.over)) : '';
  const about = [cost && !item.running ? cost : '', item.modelNote ?? '', expectedTitle].filter(Boolean).join('\n');
  const line = (
    <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} onClick={(e) => { closedByLine.current = fold.open; fold.toggle(e); }} data-turn-fold={item.running ? 'live' : 'done'} {...(about ? { 'aria-description': about } : {})} className={cn('text-meta -mx-2 min-w-0 max-w-full justify-start gap-1 self-start text-subtle-foreground', item.running ? 'min-h-0 shrink-0' : '-my-1.25 shrink')}>
      {item.running ? null : <FoldChevron open={fold.open} className="size-icon-sm!" />}
      <span data-work-label className="min-w-0 truncate">
        {item.running ? (steps || WORK_ROW.thought) : (
          <>
            {item.thoughtOnly ? WORK_ROW.thought : WORK_ROW.worked}
            {item.ms !== null && item.ms > 0 ? <span data-work-time className="tabular-nums">{` ${formatDuration(item.ms)}`}</span> : null}
            {steps ? ` \u00b7 ${steps}` : null}
          </>
        )}
        {failed}
        {exp?.over ? <span data-expected="over">{` \u00b7 ${TURN_ACTUALS.expected.over}`}</span> : null}
      </span>
    </Button>
  );
  const wrapped = about ? <Tooltip label={about} className="min-w-0 max-w-full self-start">{line}</Tooltip> : line;
  // ticket 2004: while the steps are open their line stays at the top of the thread, so they can be closed from anywhere in them.
  // The wrapper is always there (only its classes change), so opening does not rebuild the button under the keyboard.
  const button = item.running ? wrapped : <div data-turn-line className={cn('flex min-w-0', fold.open && 'sticky top-0 layer-sticky -mt-2 -mb-1 bg-background pt-2 pb-1')}>{wrapped}</div>;
  // Closed by its line from further down, the turn's top comes back into view (without it the reader lands somewhere in the next turns).
  // Only by its line: a level change closes every turn at once and must not move the thread.
  const wasOpen = useRef(fold.open);
  useLayoutEffect(() => {
    const el = ref.current;
    const closed = wasOpen.current && !fold.open;
    wasOpen.current = fold.open;
    const byLine = closedByLine.current;
    closedByLine.current = false;
    if (!closed || !byLine || !el) return;
    const scroller = scrollParent(el);
    if (scroller && el.getBoundingClientRect().top < scroller.getBoundingClientRect().top) el.scrollIntoView({ block: 'start' });
  }, [fold.open]);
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
          {/* The working block carries the steps toggle in its head; a part of the turn that has no block shows it alone. */}
          {live ? <StepsOpenContext.Provider value={fold.open}><TurnStepsContext.Provider value={item.steps > 0 ? button : null}>{live}</TurnStepsContext.Provider></StepsOpenContext.Provider> : item.steps > 0 ? <div className="flex min-w-0">{button}</div> : null}
        </>
      ) : <>{button}{body}</>}
    </div>
  );
}

/** Memoised: a finished turn is not drawn again while a later reply streams. */
export const CalmTurn = memo(CalmTurnImpl);
