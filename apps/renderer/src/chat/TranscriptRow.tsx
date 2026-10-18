import { CHAT_SYNC, RENDERER, REWIND, SENDING } from '#config';
import { Rewind } from 'lucide-react';
import { memo, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { Button, IconButton, Tooltip } from '../ui';
import { useRewind } from '../rewind/rewindStore';
import { useNow } from '../lib/useNow';
import { NoticeRow } from './AgentActivity';
import { SubagentCard } from '../details/AgentChip';
import { AnswerActions } from './AnswerActions';
import { BubbleAttachments } from './BubbleAttachments';
import { FilesChangedCard } from './FilesChangedCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { StoppedRow } from './StoppedRow';
import { StreamingMarkdown } from './StreamingMarkdown';
import type { TimelineItem } from './timeline';
import { useMetered } from './usage';
import { WorkRow } from './WorkRow';
import { plural } from '../lib/format';

type WorkItem = Extract<TimelineItem, { kind: 'work' }>;

/** Only a running turn ticks ("Working for 12s"); settled rows never re-render on the clock. */
function LiveWorkRow({ item, metered }: { item: WorkItem; metered: boolean }) {
  const now = useNow(RENDERER.clockTickMs);
  return <WorkRow item={item} now={now} metered={metered} />;
}

interface RowProps {
  item: TimelineItem;
  sessionId: string;
  /** The newest finished answer keeps its actions visible. */
  latest: boolean;
  /**
   * ticket 61: the row arrived live (after the transcript loaded), so a sent message rises in. Read once at mount: a
   * re-render never restarts or cuts it. Streaming text has its own opacity-only fade and never moves.
   */
  enter?: boolean | undefined;
}

type UserItem = Extract<TimelineItem, { kind: 'user' }>;

/**
 * ticket 63: a message sent while Claude works waits here (muted, labelled) until the host folds it into the turn.
 * Edit takes it back into the composer; Cancel drops it. Either says nothing when Claude already took it.
 */
function QueuedBubble({ item, sessionId, enter }: { item: UserItem; sessionId: string; enter: boolean }) {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  // ticket 199: say plainly where the message is. The app holds it (the agent cannot read one mid-turn), the agent holds it behind a
  // card that still waits for the user's answer, or it was sent into the running turn / as Send now.
  const waitingCard = useIdx((s) => (s.permissions[sessionId]?.length ?? 0) > 0);
  const state = item.heldBy === 'host' ? SENDING.state.held
    : waitingCard ? SENDING.state.waitingCard
    : item.queuedAs === 'now' ? SENDING.state.sentNow
    : SENDING.state.sent;
  const withdraw = (edit: boolean) => {
    setBusy(true);
    void actions.withdrawQueued(sessionId, item.id, edit).finally(() => setBusy(false));
  };
  return (
    <div data-queued className={cn('flex flex-col items-end gap-1', enter && 'animate-message-in')}>
      <div data-bubble className="flex min-w-0 max-w-bubble-max flex-col gap-2 rounded-2xl border border-dashed border-border px-3.5 py-2.5 text-prose text-muted-foreground">
        <BubbleAttachments paths={item.images} names={item.imageNames} />
        {item.text ? <p className="whitespace-pre-wrap wrap-anywhere">{item.text}</p> : null}
      </div>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span data-queued-state className="min-w-0 px-1">{state}</span>
        <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => withdraw(true)}>Edit</Button>
        <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => withdraw(false)}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * ticket 63/77: turns read back from a terminal session start under a calm divider (never a bubble). agy's own history
 * is encrypted, so its divider says so instead of counting rows; a branch (the terminal went on from an earlier point)
 * says that both are kept and offers the chat's branch.
 */
function SyncedDivider({ item, sessionId }: { item: Extract<TimelineItem, { kind: 'synced' }>; sessionId: string }) {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const { count } = item;
  const label = item.note
    ? CHAT_SYNC.markerPrefix
    : `${CHAT_SYNC.markerPrefix} · ${plural(count, 'new message', 'new messages')}`;
  return (
    <div className="flex flex-col gap-1.5">
      <div role="separator" aria-label={label} data-synced className="flex items-center gap-3 text-xs text-muted-foreground">
        <span aria-hidden className="h-hairline flex-1 bg-border" />
        <span>{label}</span>
        <span aria-hidden className="h-hairline flex-1 bg-border" />
      </div>
      {item.note ? <p data-synced-note className="text-center text-xs text-muted-foreground">{item.note}</p> : null}
      {item.fork ? (
        <div data-synced-fork className="flex flex-wrap items-center justify-center gap-2 text-center text-xs text-muted-foreground">
          <span><span className="font-medium text-foreground">{CHAT_SYNC.forkTitle}.</span> {CHAT_SYNC.forkDetail}</span>
          {item.branchable ? (
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => { setBusy(true); void actions.keepChatBranch(sessionId, item.id).finally(() => setBusy(false)); }}>
              {CHAT_SYNC.forkKeepChat}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** ticket 227: "Rewind to here" beside a prompt, shown on hover or keyboard focus; it sits left of the bubble, never over its text. */
function RewindButton({ sessionId, promptId }: { sessionId: string; promptId: string }) {
  return (
    // ticket 326: the Tooltip's own wrapper is what is placed beside the bubble (absolute), so the tooltip anchors to the button, not to a zero-size span.
    <Tooltip label={REWIND.copy.tooltip} className="absolute right-full top-1/2 mr-1 -translate-y-1/2">
      <IconButton label={REWIND.copy.menuItem} size="sm" variant="ghost-muted" data-testid="rewind-here"
        className="opacity-0 transition-quick group-hover/user:opacity-100 focus-visible:opacity-100"
        onClick={() => useRewind.getState().open(sessionId, promptId)}>
        <Rewind aria-hidden className="size-icon-sm" />
      </IconButton>
    </Tooltip>
  );
}

/**
 * A prompt the agent has read. ticket 149: prompts sent back to back (queued while Claude worked, answered together) sit close as
 * one group. ticket 199: one that was sent into a running turn and has since been read says "Seen" once (the CLI replayed it).
 */
function DeliveredPrompt({ item, sessionId, enter }: { item: UserItem; sessionId: string; enter: boolean }) {
  const seen = useIdx((s) => s.seenMidTurn[item.id] === true);
  // ticket 326: the 70% cap is on the column (a percentage of the full row, which is definite). It used to sit on the bubble inside
  // a shrink-to-fit column, so it resolved against the column the bubble itself sized and a short message got 70% of its own
  // width ("wtf man ?" on three lines). The Rewind button is absolutely placed beside the bubble: it takes no room from it.
  return (
    <div data-user-row data-prompt-id={item.id} className={cn('group/user flex items-center justify-end not-first:mt-4 [[data-user-row]+&]:-mt-4', enter && 'animate-message-in')}>
      <div className="flex min-w-0 max-w-bubble-max flex-col items-end gap-1">
        <div data-bubble className="relative flex min-w-0 max-w-full flex-col gap-2 rounded-2xl bg-message px-3.5 py-2.5 text-prose">
          <RewindButton sessionId={sessionId} promptId={item.id} />
          <BubbleAttachments paths={item.images} names={item.imageNames} />
          {item.text ? <p className="whitespace-pre-wrap wrap-anywhere">{item.text}</p> : null}
        </div>
        {seen ? <span data-seen className="px-1 text-xs text-muted-foreground">{SENDING.state.seen}</span> : null}
      </div>
    </div>
  );
}

function Row({ item, sessionId, latest, enter: enterProp }: RowProps) {
  const [enter] = useState(enterProp === true);
  const metered = useMetered(sessionId);
  switch (item.kind) {
    case 'synced':
      return <SyncedDivider item={item} sessionId={sessionId} />;
    case 'user':
      if (item.queued) return <QueuedBubble item={item} sessionId={sessionId} enter={enter} />;
      return <DeliveredPrompt item={item} sessionId={sessionId} enter={enter} />;
    case 'work':
      return item.live ? <LiveWorkRow item={item} metered={metered} /> : <WorkRow item={item} now={0} metered={metered} sessionId={sessionId} />;
    case 'text':
      // Only a reply that is streaming fades in. A row that mounts finished (a whole answer arriving at once,
      // history, switching sessions) renders at full opacity: `stream-in` starts from 0 on every mount.
      return item.answer ? (
        // Polish A: keyed apart from the streaming row, so a finished reply is a new element, not the streamed one
        // reshaped in place (which the browser counted as a layout shift of the whole reply).
        <div key="answer" data-answer className="group/answer relative">
          <Markdown text={item.text} />
          <AnswerActions sessionId={sessionId} answer={item.answer} latest={latest} />
        </div>
      ) : (
        <div key="text" data-streaming={item.streaming || undefined} className={cn(item.streaming && 'stream-in')}>
          {item.streaming ? <StreamingMarkdown text={item.text} /> : <Markdown text={item.text} />}
          {/* Polish A: the answer's action row is held while it streams, so the reply does not grow (and the rows
              around it do not move) at the moment it finishes and the actions appear. Same height as AnswerActions. */}
          {item.streaming ? <div aria-hidden data-testid="answer-actions-slot" className="mt-1 h-control-sm" /> : null}
        </div>
      );
    case 'files':
      return <FilesChangedCard sessionId={sessionId} messageId={item.messageId} files={item.files} diffAvailable={item.diff} />;
    case 'agent':
      return <SubagentCard item={item} sessionId={sessionId} />;
    case 'notice':
      return item.part.kind === 'stopped' ? <StoppedRow sessionId={sessionId} messageId={item.id.replace(/-notice$/, '')} /> : <NoticeRow id={item.id} part={item.part} group={item.group} repeat={item.repeat} sessionId={sessionId} />;
  }
}

/** Value equality for the item kinds whose content is plain; work/files rows rely on the timeline's per-turn reuse. */
export function sameRow(a: TimelineItem, b: TimelineItem): boolean {
  if (a === b) return true;
  if (a.kind === 'text' && b.kind === 'text') {
    return a.id === b.id && a.text === b.text && a.streaming === b.streaming
      && a.answer?.markdown === b.answer?.markdown && a.answer?.promptId === b.answer?.promptId && a.answer?.usage === b.answer?.usage && a.answer?.sameModel === b.answer?.sameModel;
  }
  if (a.kind === 'user' && b.kind === 'user') return a.id === b.id && a.queued === b.queued && a.text === b.text && a.images.join('\n') === b.images.join('\n') && (a.imageNames ?? []).join('\n') === (b.imageNames ?? []).join('\n');
  if (a.kind === 'notice' && b.kind === 'notice') return a.id === b.id && a.part === b.part && a.group === b.group && a.repeat === b.repeat;
  if (a.kind === 'synced' && b.kind === 'synced') return a.id === b.id && a.count === b.count && a.note === b.note && a.fork === b.fork && a.branchable === b.branchable;
  return false;
}

/** One transcript row. Memoised: while a reply streams only the rows of the live turn re-render. */
export const TranscriptRow = memo(Row, (prev, next) => prev.sessionId === next.sessionId && prev.latest === next.latest && sameRow(prev.item, next.item));
