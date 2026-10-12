import { Brain, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import type { TimelineItem, WorkEntry } from './timeline';
import { toolIcon, toolSummary } from './tools';
import { usageLine } from './usage';

export function Entry({ entry }: { entry: WorkEntry }) {
  const [open, setOpen] = useState(false);
  if (entry.kind === 'note') return <p className="py-1 text-sm text-foreground/80">{entry.text}</p>;
  const isTool = entry.kind === 'tool';
  const Icon = isTool ? toolIcon(entry.call.name) : Brain;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 py-1 text-left text-sm text-foreground/80 hover:text-foreground">
        <Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{isTool ? entry.call.name : 'Thinking'}</span>
        {isTool ? <span data-tool-summary className="min-w-0 truncate text-muted-foreground">{toolSummary(entry.call.name, entry.call.input)}</span> : null}
        {isTool && entry.call.isError ? <span className="text-xs text-error-foreground">failed</span> : null}
      </button>
      {open ? (
        <pre className="mb-2 max-h-composer-max overflow-auto rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">
          {isTool ? `${JSON.stringify(entry.call.input, null, 2)}${entry.call.output ? `\n\n${entry.call.output}` : ''}` : entry.text}
        </pre>
      ) : null}
    </div>
  );
}

/** The step a running turn is on: its newest tool call (name + one-line summary) or Thinking. Notes don't count. */
function LiveStep({ entries }: { entries: WorkEntry[] }) {
  const last = [...entries].reverse().find((e) => e.kind !== 'note');
  if (!last) return null;
  const Icon = last.kind === 'tool' ? toolIcon(last.call.name) : Brain;
  return (
    <span data-testid="live-step" className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <span aria-hidden>·</span>
      <Icon aria-hidden className="size-icon-sm shrink-0" />
      <span className="shrink-0">{last.kind === 'tool' ? last.call.name : 'Thinking'}</span>
      {last.kind === 'tool' ? <span className="min-w-0 truncate">{toolSummary(last.call.name, last.call.input)}</span> : null}
    </span>
  );
}

export function WorkRow({ item, now }: { item: Extract<TimelineItem, { kind: 'work' }>; now: number }) {
  const [open, setOpen] = useState(false);
  const label = item.live
    ? `Working for ${formatDuration(now - item.startedAt)}`
    : item.durationMs !== null ? `Worked for ${formatDuration(item.durationMs)}` : `Worked · ${item.entries.length} steps`;
  return (
    <div className="border-b border-border/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} disabled={item.entries.length === 0}
        title={item.usage && !item.live ? usageLine(item.usage) : undefined}
        className="flex h-control-sm w-full min-w-0 items-center gap-1 text-sm text-muted-foreground transition-quick hover:text-foreground">
        <span className={cn('shrink-0', item.live && 'animate-pulse-status')}>{label}</span>
        {item.live ? <LiveStep entries={item.entries} /> : null}
        {item.entries.length > 0 ? <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} /> : null}
      </button>
      {open ? <div className="pb-2">{item.entries.map((e, i) => <Entry key={i} entry={e} />)}</div> : null}
    </div>
  );
}
