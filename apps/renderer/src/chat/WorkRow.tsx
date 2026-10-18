import { Brain } from 'lucide-react';
import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { formatDuration, plural } from '../lib/format';
import type { TimelineItem, WorkEntry } from './timeline';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { SentFiles } from './SentFiles';
import { thinkingMarkdown } from './thinkingMarkdown';
import { ToolImages, ToolStep } from './ToolStep';
import { FOLD_HEADER, FoldChevron, useFold } from '../ui/Fold';
import { formatElapsed, stepElapsed, stepStatus } from './toolSteps';
import { toolIcon, toolSummary } from './tools';
import { usageLine } from './usage';
import { TurnFooter } from './TurnFooter';
import { thinkingLabel, workCounts } from './workSummary';
import { hidesThinking, useDetailLevelInForce, useFoldDefault } from './detailLevel';

/**
 * One entry of a work fold (also a subagent's nested steps, ticket 62). `live`/`now` drive a running step's status and time.
 * `foldId` (ticket 246) names the thinking row's fold: the work block's id plus the entry's place in it.
 */
export function Entry({ entry, live = false, now = 0, foldId }: { entry: WorkEntry; live?: boolean; now?: number; foldId?: string | undefined }) {
  // Thinking: summarised text when the SDK sends it; an empty block has nothing to open.
  const empty = entry.kind !== 'thinking' || entry.text.trim() === '';
  const fold = useFold(foldId ?? null, useFoldDefault('thinking'), { disabled: empty });
  if (entry.kind === 'note') return <p className="py-1 text-sm text-foreground/80">{entry.text}</p>;
  if (entry.kind === 'tool') return <ToolStep call={entry.call} live={live} now={now} />;
  return (
    <div data-fold={foldId}>
      <button {...fold.buttonProps} disabled={empty}
        className={cn(FOLD_HEADER, 'py-1 text-foreground/80 hover:text-foreground disabled:hover:text-foreground/80')}>
        {empty ? <span aria-hidden className="size-icon shrink-0" /> : <FoldChevron open={fold.open} />}
        <Brain aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium">{empty ? 'Thinking' : thinkingLabel(entry.text)}</span>
      </button>
      {fold.open ? <div {...fold.panelProps} className="mb-2 ml-6 text-sm text-muted-foreground"><Markdown text={thinkingMarkdown(entry.text)} /></div> : null}
    </div>
  );
}

/** The step a running turn is on: its newest tool call (name + one-line summary) or Thinking. Notes don't count. */
function LiveStep({ entries, now }: { entries: WorkEntry[]; now: number }) {
  const last = [...entries].reverse().find((e) => e.kind !== 'note');
  if (!last) return null;
  const elapsed = last.kind === 'tool' ? stepElapsed(last.call, stepStatus(last.call, true), now) : null;
  const Icon = last.kind === 'tool' ? toolIcon(last.call.name) : Brain;
  return (
    <span data-testid="live-step" className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
      <span aria-hidden>·</span>
      <Icon aria-hidden className="size-icon-sm shrink-0" />
      <span className="shrink-0">{last.kind === 'tool' ? last.call.name : 'Thinking'}</span>
      {last.kind === 'tool' ? <span className="min-w-0 flex-1 truncate">{toolSummary(last.call.name, last.call.input)}</span> : null}
      {elapsed !== null ? <span data-elapsed className="shrink-0 tabular-nums">{formatElapsed(elapsed)}</span> : null}
    </span>
  );
}

export function WorkRow({ item, now, metered = false, sessionId }: { item: Extract<TimelineItem, { kind: 'work' }>; now: number; metered?: boolean | undefined; sessionId?: string | undefined }) {
  const empty = item.entries.length === 0;
  const fold = useFold(item.id, useFoldDefault('work'), { disabled: empty });
  const level = useDetailLevelInForce();
  // ticket 149: a turn whose only work was thinking "Thought", not "Worked · 1 step".
  const thoughtOnly = item.entries.length > 0 && item.entries.every((e) => e.kind === 'thinking');
  const modelLabel = useTurnModelLabel(item.usage);
  const { steps, failed, fixed, files } = workCounts(item.entries, item.live);
  // ticket 246: the closed row says what is inside: "Worked for 1m 34s · 5 steps · 1 failed · 2 files".
  const head = item.live
    ? `Working for ${formatDuration(now - item.startedAt)}`
    : thoughtOnly ? (item.durationMs !== null ? `Thought for ${formatDuration(item.durationMs)}` : 'Thought')
    : item.durationMs !== null ? `Worked for ${formatDuration(item.durationMs)}` : 'Worked';
  return (
    <div className="border-b border-border/60" data-fold={item.id}>
      <button {...fold.buttonProps} disabled={empty}
        title={item.usage && !item.live ? usageLine(item.usage, { metered, modelLabel }) : undefined}
        className={cn(FOLD_HEADER, 'h-control-sm text-muted-foreground hover:text-foreground')}>
        {empty ? <span aria-hidden className="size-icon shrink-0" /> : <FoldChevron open={fold.open} />}
        <span data-work-label className={cn(item.live ? 'shrink-0 animate-pulse-status whitespace-nowrap' : 'min-w-0 truncate')}>
          {head}
          {steps > 0 ? ` \u00b7 ${plural(steps, 'step')}` : null}
          {failed > 0 ? <span data-failed-count className="text-error-foreground">{` \u00b7 ${failed} failed`}</span> : null}
          {failed === 0 && fixed > 0 ? <span data-failed-count="fixed">{` \u00b7 ${fixed} failed, fixed`}</span> : null}
          {files > 0 ? ` \u00b7 ${plural(files, 'file')}` : null}
        </span>
        {item.live ? <LiveStep entries={item.entries} now={now} /> : null}
      </button>
      {fold.open ? <div {...fold.panelProps} data-steps className="pb-2 pl-6">{item.entries.map((e, i) => (e.kind === 'thinking' && hidesThinking(level) && !thoughtOnly ? null : <Entry key={i} entry={e} live={item.live} now={now} foldId={`${item.id}:thinking:${i}`} />))}</div> : null}
      {/* ticket 152: files Claude sent show without opening the fold. */}
      <SentFiles entries={item.entries} />
      {/* ticket 271: pictures a tool returned stay in view while the steps are folded (the open steps show their own). */}
      {!fold.open ? item.entries.map((e) => (e.kind === 'tool' && e.call.images?.length ? <ToolImages key={e.call.id} call={e.call} className="ml-6" /> : null)) : null}
      {/* ticket 187: a finished turn with no prose (tool-only, thought only, an error) keeps its footer here. */}
      {item.footer && item.usage && sessionId && !item.live ? <TurnFooter sessionId={sessionId} usage={item.usage} sameModel={item.sameModel === true} omitTime={item.durationMs !== null} className="block py-1" /> : null}
    </div>
  );
}
