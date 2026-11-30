import type { AgentChoice } from '#config';
import { type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Button } from '../ui/Button';
import { FoldChevron, useFold } from '../ui/Fold';

/**
 * The one quiet divider for events in a thread: the agent or model changed, the chat continued in another agent, a limit was hit or
 * lifted, the conversation was compacted, turns were read back from a terminal, replayed rows were hidden. A hairline across the
 * column, broken in the middle by one glyph, the words, and (for a change of agent or model) the old and the new side with their
 * marks. Every event uses this component, so they all look alike. With `children` the words are a button that folds the
 * detail open under the line (what was carried over, the tokens before and after).
 */
export type ThreadMarkerKind = 'handoff' | 'model' | 'compacted' | 'limit' | 'resumed' | 'synced' | 'self' | 'repaired' | 'event';

/** One side of a change: the agent's mark (optional) and a short name ("Opus 5.5"). */
export interface ThreadMarkerSide {
  agent?: AgentChoice | undefined;
  label: string;
}

export interface ThreadMarkerProps {
  kind: ThreadMarkerKind;
  /** The words ("Continued in", "Context compacted"). Also the accessible name, with the sides and the detail. */
  label: string;
  from?: ThreadMarkerSide | undefined;
  to?: ThreadMarkerSide | undefined;
  /** Quiet words after a middle dot ("91k → 12k tokens", "resets 15:45"). */
  detail?: string | undefined;
  /** A quiet kit button beside the words (Show raw transcript). Never inside the fold button. */
  action?: ReactNode;
  /** What the words open to. Without it the words are plain text. */
  children?: ReactNode;
  /** Remembers the fold per chat (the transcript's FoldScope). */
  foldId?: string | undefined;
  defaultOpen?: boolean;
  /** `sm`: a same-agent model change or a minor event; `md`: an agent change, a limit, a compaction. */
  size?: 'sm' | 'md';
  /** `attention` (stronger ink) for a limit that stopped the chat; everything else is quiet ink. Never amber or red: a marker reports, it does not ask. */
  tone?: 'quiet' | 'attention';
  className?: string;
  /** Extra data attributes for tests and live checks. */
  data?: Record<`data-${string}`, string | undefined>;
}

/** The plain words of a marker, for its accessible name and for tests. */
export function threadMarkerText({ kind, label, from, to, detail }: Pick<ThreadMarkerProps, 'kind' | 'label' | 'from' | 'to' | 'detail'>): string {
  const between = kind === 'handoff' ? ' to ' : ' → ';
  const sides = from && to ? ` ${from.label}${between}${to.label}` : to ? ` ${to.label}` : from ? ` ${from.label}` : '';
  return `${label}${sides}${detail ? ` · ${detail}` : ''}`;
}

/** v5: the names on either side of a change read in secondary ink at medium weight; the words around them stay tertiary. No marks, no icons. */
function Side({ side }: { side: ThreadMarkerSide }) {
  return <span data-marker-side className="min-w-0 truncate font-medium text-muted-foreground">{side.label}</span>;
}

export function ThreadMarker({ kind, label, from, to, detail, action, children, foldId, defaultOpen = false, size = 'md', tone = 'quiet', className, data }: ThreadMarkerProps) {
  const foldable = children !== undefined && children !== null && children !== false;
  const fold = useFold(foldId ?? null, defaultOpen, { disabled: !foldable });
  const name = threadMarkerText({ kind, label, from, to, detail });
  const words = (
    <>
      <span className={cn('shrink-0', tone === 'attention' ? 'font-medium text-foreground' : 'text-subtle-foreground')}>{label}</span>
      {from ? <Side side={from} /> : null}
      {from && to ? <span aria-hidden className="shrink-0">{kind === 'handoff' ? 'to' : '\u2192'}</span> : null}
      {to ? <Side side={to} /> : null}
      {detail ? <span data-marker-detail className="min-w-0 truncate">{`\u00b7 ${detail}`}</span> : null}
      {foldable ? <FoldChevron open={fold.open} size="sm" className="text-subtle-foreground" /> : null}
    </>
  );
  return (
    <div data-thread-marker={kind} data-marker-size={size} {...data} className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div role="separator" aria-label={name} className="type-meta flex min-w-0 items-center gap-3 text-subtle-foreground">
        <span aria-hidden className="h-hairline min-w-6 flex-1 bg-separator" />
        {foldable ? (
          <Button look="text" variant="quiet" size="sm" {...fold.buttonProps} className="min-w-0 max-w-full gap-1.5 text-subtle-foreground">
            {words}
          </Button>
        ) : (
          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">{words}</span>
        )}
        {action ? <span className="shrink-0">{action}</span> : null}
        <span aria-hidden className="h-hairline min-w-6 flex-1 bg-separator" />
      </div>
      {foldable && fold.open ? (
        <div {...fold.panelProps} data-marker-body className="mx-auto w-full max-w-prose-measure type-meta text-muted-foreground">
          {children}
        </div>
      ) : null}
    </div>
  );
}
