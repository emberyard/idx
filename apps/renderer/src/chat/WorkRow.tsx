import { Brain, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { formatDuration, plural } from '../lib/format';
import type { TimelineItem, WorkEntry } from './timeline';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { SentFiles } from './SentFiles';
import { thinkingMarkdown } from './thinkingMarkdown';
import { ToolStep } from './ToolStep';
import { formatElapsed, stepElapsed, stepStatus, toolUseError } from './toolSteps';
import { toolIcon, toolSummary } from './tools';
import { usageLine } from './usage';
import { TurnFooter } from './TurnFooter';

/** One entry of a work fold (also a subagent's nested steps, ticket 62). `live`/`now` drive a running step's status and time. */
export function Entry({ entry, live = false, now = 0 }: { entry: WorkEntry; live?: boolean; now?: number }) {
  const [open, setOpen] = useState(false);
  if (entry.kind === 'note') return <p className="py-1 text-sm text-foreground/80">{entry.text}</p>;
  if (entry.kind === 'tool') return <ToolStep call={entry.call} live={live} now={now} />;
  // Thinking: summarised text when the SDK sends it; an empty block has nothing to open.
  const empty = entry.text.trim() === '';
  return (
    <div>
      <button type="button" aria-expanded={open} disabled={empty} onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 py-1 text-left text-sm text-foreground/80 hover:text-foreground disabled:hover:text-foreground/80">
        <Brain aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">Thinking</span>
        {!empty ? <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 text-muted-foreground transition-quick', open && 'rotate-90')} /> : null}
      </button>
      {open ? <div className="mb-2 ml-6 text-sm text-muted-foreground"><Markdown text={thinkingMarkdown(entry.text)} /></div> : null}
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
    <span data-testid="live-step" className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <span aria-hidden>·</span>
      <Icon aria-hidden className="size-icon-sm shrink-0" />
      <span className="shrink-0">{last.kind === 'tool' ? last.call.name : 'Thinking'}</span>
      {last.kind === 'tool' ? <span className="min-w-0 truncate">{toolSummary(last.call.name, last.call.input)}</span> : null}
      {elapsed !== null ? <span data-elapsed className="shrink-0 tabular-nums">{formatElapsed(elapsed)}</span> : null}
    </span>
  );
}

/** Steps that ran and failed (a call that never ran, the CLI's tool_use_error, is a quiet retry, not a failure). */
export function failedSteps(entries: readonly WorkEntry[], live: boolean): number {
  return entries.filter((e) => e.kind === 'tool' && stepStatus(e.call, live) === 'error' && toolUseError(e.call.output) === null).length;
}

export function WorkRow({ item, now, metered = false, sessionId }: { item: Extract<TimelineItem, { kind: 'work' }>; now: number; metered?: boolean | undefined; sessionId?: string | undefined }) {
  const [open, setOpen] = useState(false);
  // ticket 149: a turn whose only work was thinking "Thought", not "Worked · 1 step".
  const thoughtOnly = item.entries.length > 0 && item.entries.every((e) => e.kind === 'thinking');
  const modelLabel = useTurnModelLabel(item.usage);
  const label = item.live
    ? `Working for ${formatDuration(now - item.startedAt)}`
    : thoughtOnly ? (item.durationMs !== null ? `Thought for ${formatDuration(item.durationMs)}` : 'Thought')
    : item.durationMs !== null ? `Worked for ${formatDuration(item.durationMs)}` : `Worked · ${plural(item.entries.length, 'step')}`;
  const failed = failedSteps(item.entries, item.live);
  return (
    <div className="border-b border-border/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} disabled={item.entries.length === 0}
        title={item.usage && !item.live ? usageLine(item.usage, { metered, modelLabel }) : undefined}
        className="flex h-control-sm w-full min-w-0 items-center gap-1 text-sm text-muted-foreground transition-quick hover:text-foreground">
        <span className={cn('shrink-0', item.live && 'animate-pulse-status')}>{label}</span>
        {failed > 0 ? <span data-failed-count className="shrink-0 text-error-foreground">· {failed} failed</span> : null}
        {item.live ? <LiveStep entries={item.entries} now={now} /> : null}
        {item.entries.length > 0 ? <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} /> : null}
      </button>
      {open ? <div data-steps className="pb-2">{item.entries.map((e, i) => <Entry key={i} entry={e} live={item.live} now={now} />)}</div> : null}
      {/* ticket 152: files Claude sent show without opening the fold. */}
      <SentFiles entries={item.entries} />
      {/* ticket 187: a finished turn with no prose (tool-only, thought only, an error) keeps its footer here. */}
      {item.footer && item.usage && sessionId && !item.live ? <TurnFooter sessionId={sessionId} usage={item.usage} sameModel={item.sameModel === true} omitTime={item.durationMs !== null} className="block py-1" /> : null}
    </div>
  );
}
