
import { TURN_ACTUALS, WORK_ROW } from '#config';
import { Brain, Ellipsis } from 'lucide-react';
import { type ReactNode, useContext, useMemo, useRef, useState } from 'react';
import { useFindHidden } from '../ui/findReveal';
import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { formatDuration, formatUsd, plural } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { useActionsOr, useIdxOr } from '../store/context';
import type { TimelineItem, WorkEntry } from './timeline';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { SentFiles } from './SentFiles';
import { thinkingMarkdown } from './thinkingMarkdown';
import { replySummary } from './replySummary';
import { ToolImages, ToolStep } from './ToolStep';
import { FOLD_HEADER, FoldChevron, useFold } from '../ui/Fold';
import { usageLine } from './usage';
import { TurnFooter } from './TurnFooter';
import { foundText } from './toolSteps';
import { editedLines, thinkingLabel, workCounts, workVerbLine, workVerbs } from './workSummary';
import { hidesThinking, OpenTurnContext, useDetailLevelInForce, useFoldDefault } from './detailLevel';
import { useSimpler } from '../store/labs';
import { followWorkDefault, useFollow } from './follow';
import { Button, Reveal, Tooltip } from '../ui';
import { STEP_GRID } from './stepGrid';

/** v5: the work line's key numbers ("2 threads", "3 files") in secondary ink at medium weight; the verbs around them stay tertiary. */
function keyFigures(line: string): ReactNode {
  return line.split(' \u00b7 ').flatMap((part, i) => {
    const m = /(\d[\d.,]*\s[A-Za-z]+)/.exec(part);
    const seg = m ? <span key={i}>{part.slice(0, m.index)}<span data-work-figure className="font-medium text-muted-foreground">{m[1]}</span>{part.slice(m.index + m[1]!.length)}</span> : <span key={i}>{part}</span>;
    return i === 0 ? [seg] : [' \u00b7 ', seg];
  });
}

/** A thinking entry's one line: its first sentence, plain words. */
const thoughtLine = (text: string): string => replySummary(text.replace(/\*\*/g, ''));

/**
 * One entry of a work fold (also a subagent's nested steps, ticket 62). `live`/`now` drive a running step's status and time.
 * `foldId` (ticket 246) names the thinking row's fold: the work block's id plus the entry's place in it.
 */
export function Entry({ entry, live = false, now = 0, foldId }: { entry: WorkEntry; live?: boolean; now?: number; foldId?: string | undefined }) {
  // Thinking: summarised text when the SDK sends it; an empty block has nothing to open.
  const empty = entry.kind !== 'thinking' || entry.text.trim() === '';
  const fold = useFold(foldId ?? null, useFoldDefault('thinking'), { disabled: empty });
  if (entry.kind === 'note') return <div data-work-note className="min-w-0 py-1 text-sm text-foreground"><Markdown text={entry.text} /></div>;
  if (entry.kind === 'tool') return <ToolStep call={entry.call} live={live} now={now} />;
  return (
    <div data-fold={foldId}>
      <div data-reveal-group="" className="group/step flex min-w-0 items-center rounded-md hover:bg-hover">
        <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} disabled={empty} className={cn('min-w-0 flex-1 justify-start disabled:opacity-100', STEP_GRID.row)}>
          <Brain aria-hidden className={cn(STEP_GRID.icon, 'text-muted-foreground')} />
          <span className="type-ui shrink-0 text-muted-foreground">{WORK_ROW.thoughtStep}</span>
          {empty || fold.open ? null : <span data-thought-line title={thinkingLabel(entry.text)} className="type-ui min-w-0 truncate text-subtle-foreground">{thoughtLine(entry.text)}</span>}
          {empty ? null : <Reveal shown={fold.open} className={STEP_GRID.icon}><FoldChevron open={fold.open} className="text-muted-foreground" /></Reveal>}
        </Button>
      </div>
      {fold.open ? <div {...fold.panelProps} className={cn('mb-2 text-sm text-muted-foreground', STEP_GRID.body)}><Markdown text={thinkingMarkdown(entry.text)} /></div> : null}
    </div>
  );
}

/** Live steps stay in the transcript. A long run shows the newest ones; the rest are one "N earlier steps" row. */
function LiveSteps({ item, now, level, thoughtOnly, panelProps }: {
  item: Extract<TimelineItem, { kind: 'work' }>;
  now: number;
  level: ReturnType<typeof useDetailLevelInForce>;
  thoughtOnly: boolean;
  panelProps: ReturnType<typeof useFold>['panelProps'];
}) {
  const [all, setAll] = useState(false);
  const visible = item.entries.map((e, i) => ({ e, i })).filter(({ e }) => !(e.kind === 'thinking' && hidesThinking(level) && !thoughtOnly));
  const tail = item.live && !all && visible.length > WORK_ROW.liveTail ? visible.slice(visible.length - WORK_ROW.liveTail) : visible;
  const hidden = visible.length - tail.length;
  return (
    <div {...panelProps} data-steps className={cn('mt-1 pb-2', STEP_GRID.indent)}>
      {hidden > 0 ? (
        <Button look="text" variant="quiet" size="sm" data-earlier-steps className={cn('justify-start self-start text-muted-foreground', STEP_GRID.row)} onClick={() => setAll(true)}>
          <Ellipsis aria-hidden className={STEP_GRID.icon} />
          <span className="type-ui">{WORK_ROW.earlierSteps(hidden)}</span>
        </Button>
      ) : null}
      {tail.map(({ e, i }) => <Entry key={i} entry={e} live={item.live} now={now} foldId={`${item.id}:thinking:${i}`} />)}
    </div>
  );
}

export function WorkRow({ item, now, metered = false, sessionId, ended = false }: { item: Extract<TimelineItem, { kind: 'work' }>; now: number; metered?: boolean | undefined; sessionId?: string | undefined; /** ticket 1177 1b-24: this turn just ended here: its time, diff button and footer fade in. */ ended?: boolean }) {
  const empty = item.entries.length === 0;
  const { steps, failed, fixed, files: counted } = workCounts(item.entries, item.live);
  // ticket 926: in a chat that stopped with an error, a run with a failed step starts open, so the failure is on screen next to the error card.
  const stoppedOnError = useIdxOr((s) => (sessionId ? s.sessions[sessionId]?.status === 'error' : false), false);
  const fold = useFold(item.id, followWorkDefault(useFollow(), item.id, useFoldDefault('work') || (stoppedOnError && failed > 0)), { disabled: empty });
  // ticket 1895: in an opened turn the turn's own line is the only summary; this run lists its steps under it, with no fold of its own.
  const inOpenTurn = useContext(OpenTurnContext) && !item.live && !empty;
  const open = inOpenTurn || fold.open;
  const level = useDetailLevelInForce();
  // ticket 1718: a closed work group renders none of its steps; find counts their results (and the agent's notes) from the stored entries and opens the group for a match.
  const rowRef = useRef<HTMLDivElement>(null);
  const rowShows = !(empty && item.live && !item.expected) && !(item.live && steps === 0 && (item.fileCount ?? counted) === 0 && !item.expected);
  useFindHidden(rowRef, rowShows && !open && !empty, () => item.entries.map((e) => (e.kind === 'tool' ? foundText(e.call) : e.kind === 'note' ? e.text : '')).join('\n'), () => { if (!fold.open) fold.toggle(); });
  // ticket 1656: thoughts listed beside the steps are counted apart, so "3 steps" is never over six rows.
  const thoughts = steps > 0 && !hidesThinking(level) ? item.entries.filter((e) => e.kind === 'thinking').length : 0;
  // ticket 149: a turn whose only work was thinking "Thought", not "Worked · 1 step".
  const thoughtOnly = item.entries.length > 0 && item.entries.every((e) => e.kind === 'thinking');
  const modelLabel = useTurnModelLabel(item.usage);
  const files = item.fileCount ?? counted;
  // ticket 693: the app owns actuals. The turn's cost sits on its last Worked line for an account billed per token (ticket 147: on a plan a
  // dollar figure reads like a bill), unless the token line under answers (which already says it) is on: one place per fact.
  // ticket 737 (Simpler layout): the Show usage of each turn switch is gone; usage stays on hover.
  const simplerUsage = useSimpler();
  const footerOn = usePrefs((p) => p.showTurnUsage) && !simplerUsage;
  const cost = item.turnEnd && metered && !footerOn && item.usage && item.usage.costUsd !== null && item.usage.costUsd > 0 ? `≈ ${formatUsd(item.usage.costUsd)}` : null;
  const exp = item.expected;
  // ticket 246: the closed row says what is inside: "Worked · 5 steps · 1 failed · 2 retried · 2 files".
  // ticket 755: the duration lives on the header. A row names the run and the steps.
  // A running block is a plain summary (steps, files): the live line under the thread is the one place that says Working.
  const head = thoughtOnly ? WORK_ROW.thought : WORK_ROW.worked;
  // ticket 942: a live run with no step yet is only the word "Working" above an answer that is already streaming, beside the live line
  // that says the same. It shows once a step lands (or when it carries the agent's own expectation).
  const actions = useActionsOr();
  // A finished run of tool steps reads as verbs; a running one, a thought-only one and an empty one keep their words.
  const verbs = useMemo(() => workVerbs(item.entries), [item.entries]);
  const verbLine = !item.live && !thoughtOnly && steps > 0 ? workVerbLine({ ...verbs, changed: files }) : '';
  const lines = useMemo(() => (verbLine ? editedLines(item.entries) : null), [verbLine, item.entries]);
  if (empty && item.live && !exp) return null;
  // ticket 1643: a live run with no tool step yet (only a thought) has no label to show: a fold with a bare chevron says nothing. The live line says Thinking.
  if (item.live && steps === 0 && files === 0 && !exp) return null;
  const usageTitle = item.usage && !item.live ? usageLine(item.usage, { metered, modelLabel }) : '';
  const expectedTitle = exp ? (exp.live ? TURN_ACTUALS.expected.titleLive(exp.label) : TURN_ACTUALS.expected.title(exp.label, formatDuration(exp.actualMs), exp.over)) : '';
  // v5: a running block never names its step: the one running line at the foot of the thread says it. The dot between parts: none before the first.
  const sep = (after: boolean): string => (item.live && !after ? '' : ' \u00b7 ');
  const took = !item.live && item.durationMs !== null && item.durationMs > 0 ? formatDuration(item.durationMs) : null;
  const lead = took ? WORK_ROW.worked : head;
  // ticket 1259 polish: a finished run with nothing to open is quiet meta on the reading edge ("Worked for 18s"), not a fold header with
  // an empty chevron slot that reads as an indented, broken row.
  const metaOnly = empty && !item.live && !exp;
  const workButton = metaOnly ? (
    <p data-work-meta className="type-meta min-w-0 truncate text-subtle-foreground" {...(usageTitle ? { 'aria-description': usageTitle } : {})}>
      <span data-work-label>
        {lead}
        {took ? <span data-work-time className={cn('font-medium tabular-nums text-muted-foreground', ended && 'animate-footer-in')}>{` ${took}`}</span> : null}
        {files > 0 ? <>{' \u00b7 '}{plural(files, 'file')}</> : null}
        {cost ? <span data-turn-cost>{` \u00b7 ${cost}`}</span> : null}
        {item.modelNote ? <span data-model-moved>{` \u00b7 ${item.modelNote}`}</span> : null}
      </span>
    </p>
  ) : (
    <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} disabled={empty}
      {...(usageTitle ? { 'aria-description': usageTitle } : {})} className={cn('type-meta -my-1 justify-start min-w-0 max-w-full shrink text-subtle-foreground', STEP_GRID.button)}>
      {/* ticket 942: the label never pulses. The live line under the thread is its one moving mark; a pulsing label beside it was a second. */}
      <span data-work-label data-live={item.live || undefined} className="min-w-0 truncate">
        {/* A running block leads with the step it is on (present tense, replaced as it moves on); a finished one with "Worked for <time>". */}
        {verbLine ? (
          // A finished turn says what it did, in verbs ("Read 3 files · ran 2 commands · edited 2 files"), then the lines its edits
          // changed, then what went wrong (visible without opening), then the time, quietest last.
          <>
            <span data-work-verbs>{keyFigures(verbLine)}</span>
            {lines && (lines.add > 0 || lines.del > 0) ? (
              <span data-work-lines title={WORK_ROW.linesTitle(lines.add, lines.del)} className="tabular-nums">
                {' \u00b7 '}<span className="text-diff-add">+{lines.add}</span>{lines.del > 0 ? <span className="ml-1 text-diff-del">−{lines.del}</span> : null}
              </span>
            ) : null}
            {failed > 0 ? <span data-failed-count className="text-danger-text">{` \u00b7 ${WORK_ROW.failed(failed)}`}</span> : null}
            {fixed > 0 ? <span data-failed-count="fixed">{` \u00b7 ${WORK_ROW.retried(fixed)}`}</span> : null}
            {took ? <>{' \u00b7 '}<span data-work-time className={cn('font-medium tabular-nums text-muted-foreground', ended && 'animate-footer-in')}>{took}</span></> : null}
            {cost ? <span data-turn-cost>{` \u00b7 ${cost}`}</span> : null}
          </>
        ) : (
          <>
            {item.live ? null : lead}
            {!item.live && took ? <span data-work-time className={cn('tabular-nums', ended && 'animate-footer-in')}>{` ${took}`}</span> : null}
            {steps > 0 ? <>{sep(false)}{plural(steps, 'step')}</> : null}
            {thoughts > 0 ? <span data-thought-count>{`${sep(steps > 0)}${WORK_ROW.thoughts(thoughts)}`}</span> : null}
            {failed > 0 ? <span data-failed-count>{` \u00b7 ${WORK_ROW.failed(failed)}`}</span> : null}
            {fixed > 0 ? <span data-failed-count="fixed">{` \u00b7 ${WORK_ROW.retried(fixed)}`}</span> : null}
            {files > 0 ? <>{sep(steps > 0 || failed > 0 || fixed > 0)}{plural(files, 'file')}</> : null}
            {cost ? <span data-turn-cost>{` \u00b7 ${cost}`}</span> : null}
          </>
        )}
        {item.modelNote ? <span data-model-moved>{` \u00b7 ${item.modelNote}`}</span> : null}
      </span>
      {exp && expectedTitle ? (
        // ticket 739: the agent's "Expected: …" line is hidden from the reply and shown here, as a small chip.
        <Tooltip label={expectedTitle}>
          <span data-expected={exp.live ? 'running' : exp.over ? 'over' : 'within'} aria-description={expectedTitle}
            className={cn('ml-2 inline-block rounded-full border px-2 text-xs align-middle', exp.over ? 'border-border text-foreground' : 'border-border')}>
            {`${TURN_ACTUALS.expected.note(exp.label)}${exp.over ? ` (${TURN_ACTUALS.expected.over})` : ''}`}
          </span>
        </Tooltip>
      ) : null}
      {/* v5: the fold's chevron sits at the end of the line, after the words. */}
      {empty ? null : <FoldChevron open={fold.open} size="sm" className="text-subtle-foreground" />}
      {/* ticket 361: the running step is named by the live status line at the bottom of the chat; not repeated here. */}
    </Button>
  );
  return (
    <div ref={rowRef} className="relative py-0.5" data-fold={item.id} data-work-row>
      {/* ticket 1486: the kit Button is shrink-0; the work line shrinks (and cuts its words) so Open changes stays inside a narrow chat. */}
      <div data-work-head className="group/work flex min-w-0 items-center gap-2 empty:hidden">
      {inOpenTurn ? null : usageTitle ? <Tooltip label={usageTitle} className="min-w-0 max-w-full">{workButton}</Tooltip> : workButton}
      {item.diffMessageId && sessionId ? (
        <Button variant="quiet" size="sm" onClick={() => actions?.openDiff({ sessionId, messageId: item.diffMessageId! })} className="ml-auto shrink-0">{WORK_ROW.openDiff}</Button>
      ) : null}
      </div>
      {/* A live run grows in the transcript (no inner scrollbar, nothing painted over the next row). A long run keeps the newest steps and folds the rest. */}
      {open ? <LiveSteps item={item} now={now} level={level} thoughtOnly={thoughtOnly} panelProps={fold.panelProps} /> : null}
      {/* ticket 152: files Claude sent show without opening the fold. */}
      {item.sentBelow ? null : <SentFiles entries={item.entries} />}
      {/* ticket 271: pictures a tool returned stay in view while the steps are folded (the open steps show their own). */}
      {!open ? item.entries.map((e) => (e.kind === 'tool' && e.call.images?.length ? <ToolImages key={e.call.id} call={e.call} className="ml-5.5" /> : null)) : null}
      {/* ticket 187: a finished turn with no prose (tool-only, thought only, an error) keeps its footer here. */}
      {item.footer && item.usage && sessionId && !item.live ? <TurnFooter sessionId={sessionId} usage={item.usage} sameModel={item.sameModel === true} omitTime={item.durationMs !== null} className={cn('block py-1', ended && 'animate-footer-in')} /> : null}
    </div>
  );
}
