import { COPY_MESSAGE, UNACTED_TURN, APP_MEMORY, CHAT_SYNC, echoesStopError, EDIT_PROMPT, TRANSCRIPT_REPAIR, PROVENANCE, RESTART_RESUME, MID_RUN, QUEUED_WORD, COMPACT_ROW, RENDERER, SENDING, sendingCopyFor } from '#config';
import { SHIP_UI } from '@idx/protocol/config-review';
import { ArrowDown, ArrowUp, CircleAlert, Ellipsis, GripVertical } from 'lucide-react';
import { memo, useContext, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { Button, DropdownMenu, FOLD_HEADER, FoldChevron, IconButton, Tooltip, Truncate, useFold, type MenuEntry } from '../ui';
import { withoutExpectation } from '@idx/protocol/measured';
import { isCorrection } from '@idx/protocol/config-correct-course';
import { useRewind } from '../rewind/rewindStore';
import { DROP_LINE } from '../sidebar/reorder';
import { liveReorder } from '../lib/liveReorder';
import { movedQueue, queueFromKey, queueKey, type QueueMove } from './queueOrder';
import { parseQuestions } from './toolSteps';
import { useNow } from '../lib/useNow';
import { NoticeRow } from './AgentActivity';
import { AwayChoiceRow } from './AwayChoiceRow';
import { DecisionRow } from './DecisionRow';
import { FreshStartRow } from './FreshStartRow';
import { ApprovalRow } from './ApprovalRow';
import { ThreadMarker } from './ThreadMarker';
import { TurnAuthor } from './TurnAuthor';
import { ChildResultRow } from './ChildResultRow';
import { BypassOfferRow } from './BypassOfferRow';
import { AnswerActions } from './AnswerActions';
import { PausedRow } from './PausedRow';
import { NotInEarlier } from './earlierRows';
import { BubbleAttachments } from './BubbleAttachments';
import { SentText } from './SentText';
import { PROMPT_BUBBLE_CLASS, PROMPT_COLUMN_CLASS, PROMPT_ROW_CLASS } from './PromptBubble';
import { CarriedMarker } from '../composer/switcher/Carried';
import { splitCarried } from '../composer/switcher/carry';
import { FixRequestText, isFixRequest } from '../ship/FixRequest';
import { AgentNoteLine, ReviewCommentsBubble } from '../review/ReviewBubbles';
import { CorrectionChip } from './CorrectionChip';
import { EditPrompt } from './EditPrompt';
import { SummaryRow } from './TurnSummaryCard';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { ShellRunRow } from './ShellRunRow';
import { UnactedRow } from './UnactedRow';
import { StoppedRow } from './StoppedRow';
import { RestartedRow } from './RestartedRow';
import { StreamingMarkdown } from './StreamingMarkdown';
import { ReplyBody } from './LongReplyFoldView';
import type { TimelineItem } from './timeline';
import type { Message } from '../host/rpc';
import { useRawTranscript } from './replayRepair';
import { useMetered } from './usage';
import { FindingsList } from './FindingsList';
import { SentCalls } from './SentFiles';
import { ResultBlock } from './ResultBlock';
import { TurnEndCard } from './TurnEndCard';
import { WorkRow } from './WorkRow';
import { formatDuration, plural } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { isRunningWork } from './runningWork';
import { lastSignal } from '../store/liveSignal';
import { LiveItemsContext } from './liveItems';
import { HELPER_JOBS_PREFIX } from './timeline';
import { HelperJobsLine } from './HelperJobsLine';
import { useInMasterChat } from '../master/MasterChatContext';
import { MasterResults } from '../master/MasterResults';
import { isWorkResultTool } from '../master/findRows';
import { isStatusQuestion, queueWait, type QueueWait } from './liveStatus';

type WorkItem = Extract<TimelineItem, { kind: 'work' }>;

/** A running step draws its own elapsed time. The fold around it does not re-render on the clock. */
function LiveWorkRow({ item, metered }: { item: WorkItem; metered: boolean }) {
  return <WorkRow item={item} now={0} metered={metered} />;
}

interface RowProps {
  item: TimelineItem;
  sessionId: string;
  /** The newest finished answer keeps its actions visible. */
  latest: boolean;
  /** ticket 1579: another agent row follows this answer without a person message between, so its action row keeps its own space (never drawn over the next row). */
  actionsInFlow?: boolean | undefined;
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
/** The drag payload of a queued message: the chat and the message, so a drop on another chat's queue does nothing. */
const QUEUE_MIME = 'application/x-idx-queued';

function PromptNote({ note, tone, held }: { note?: string | undefined; tone?: 'info' | 'warning' | 'error' | undefined; held?: boolean | undefined }) {
  // The chip already says "Not sent". A second sentence under the bubble is a banner.
  if (!note || held) return null;
  const color = tone === 'error' ? 'text-danger-text' : tone === 'warning' && !held ? 'text-muted-foreground' : 'text-muted-foreground';
  return <p data-prompt-note className={`flex items-start gap-1 text-xs ${color}`}>{tone === 'error' ? <CircleAlert aria-hidden className="mt-px size-icon-sm shrink-0" /> : null}{note}</p>;
}

/** Task parts only (id, status, and what queueWait reads). A text token does not change it. */
function taskPartsSig(messages: readonly Message[] | undefined): string {
  if (!messages) return '';
  let sig = '';
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'task') continue;
      sig += `${m.id}\0${p.taskId}\0${p.status}\0${p.taskType}\0${p.background ? 1 : 0}\0${p.toolUseId ?? ''};`;
    }
  }
  return sig;
}

import { CopyMessageButton } from './CopyMessageButton';

function QueuedBubble({ item, sessionId, enter }: { item: UserItem; sessionId: string; enter: boolean }) {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState<'above' | 'below' | null>(null);
  // ticket 199: say plainly where the message is. The app holds it (the agent cannot read one mid-turn), the agent holds it behind a
  // card that still waits for the user's answer, or it was sent into the running turn / as Send now.
  const card = useIdx((s) => s.permissions[sessionId]?.[0]);
  const waitingCard = card !== undefined;
  // ticket 1407: a message queued behind a card is never stuck there: its row offers Skip the card and send now (the card is dismissed,
  // nothing approved) and, for a one-question card, Use as the answer. Only where the agent itself holds the message (Claude steers);
  // a message the app holds (Gemini) goes after the turn and has Edit / Cancel.
  const questionCard = card !== undefined && (card.isQuestion === true || card.tool === 'AskUserQuestion');
  const oneQuestion = questionCard && parseQuestions(card.input).length === 1;
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const words = sendingCopyFor(kind);
  // ticket 689: a message sent with Send into a steering agent (Claude) is read only when the running step ends. Say which step, for how long,
  // and (after a while) offer Send now on the message itself, which moves that step to the background instead of stopping it.
  const items = useContext(LiveItemsContext);
  const store = useIdxStore();
  const queuedAt = useIdx((s) => s.messages[sessionId]?.find((m) => m.id === item.id)?.ts);
  const taskSig = useIdx((s) => taskPartsSig(s.messages[sessionId]));
  const messages = useMemo(() => {
    void taskSig;
    return store.getState().messages[sessionId] ?? EMPTY_MESSAGES;
  }, [taskSig, sessionId, store]);
  // A message sent while the conversation is being compacted waits for that, and says so.
  const compacting = useIdx((s) => s.activity[sessionId]?.kind === 'compacting');
  const steering = words.mode === 'steer' && item.heldBy !== 'host' && !waitingCard;
  // ticket 839: a message the app holds says how long the turn it waits on has run, so a long wait is never a mystery.
  const heldHere = item.heldBy === 'host' && !waitingCard;
  const wait = useMemo<QueueWait | null>(() => (steering || heldHere ? queueWait(items, messages) : null), [steering, heldHere, items, messages]);
  const statusAsk = steering && isStatusQuestion(item.text);
  // A queued row ticks only while its label names a duration. An idle queue does not subscribe.
  const now = useNow(steering || heldHere ? RENDERER.clockTickMs : 0);
  const waitingStep = steering && wait?.step != null && item.queuedAs !== 'now' ? wait.step : null;
  const state = item.heldBy === 'host' ? (heldHere && wait?.turnSince != null ? words.state.heldFor(formatDuration(Math.max(0, now - wait.turnSince))) : words.state.held)
    : waitingCard ? (questionCard ? SENDING.state.waitingQuestion : SENDING.state.waitingCard)
    : compacting ? COMPACT_ROW.queuedBehind
    : words.mode === 'native-queue' ? words.state.queued(item.queuePosition)
    : item.queuedAs === 'now' ? words.state.sentNow
    // The running step is already the status line. The queue says Queued once.
    : waitingStep !== null ? QUEUED_WORD
    : words.state.sent;
  // Shown after SENDING.queuedNow.afterMs of waiting; before that it holds its place (invisible) so nothing moves when it appears.
  const nowOffered = waitingStep !== null;
  const nowDue = nowOffered && queuedAt !== undefined && now - queuedAt >= SENDING.queuedNow.afterMs;
  const queuedTitle = waitingStep !== null ? `${words.whyQueued} ${SENDING.state.waitingStep(waitingStep, wait?.since != null ? formatDuration(now - wait.since) : null)} ${SENDING.state.waitingStepHint}` : waitingCard ? '' : words.whyQueued;
  const sendNow = () => {
    setBusy(true);
    void actions.promoteQueued(sessionId, item.id).finally(() => setBusy(false));
  };
  const behindCard = waitingCard && kind !== undefined && SENDING.blocked.skipClis.includes(kind) && item.heldBy !== 'host';
  // Use as the answer carries text only: a message with pictures keeps Skip (nothing of it is dropped).
  const textOnly = (item.images?.length ?? 0) === 0;
  const answerWith = () => {
    setBusy(true);
    void actions.answerWithQueued(sessionId, item.id).finally(() => setBusy(false));
  };
  const withdraw = (edit: boolean) => {
    setBusy(true);
    void actions.withdrawQueued(sessionId, item.id, edit).finally(() => setBusy(false));
  };
  // ticket 340: the line of queued messages. Reordering is only ever the person's gesture; the order never changes by itself.
  const key = useIdx((s) => queueKey(s.messages[sessionId]));
  const queue = useMemo(() => queueFromKey(key), [key]);
  const at = queue.findIndex((q) => q.id === item.id);
  const total = queue.length;
  const reorder = words.withdrawable && total > 1 && at >= 0;
  const earlier = reorder ? movedQueue(queue, item.id, 'earlier') : null;
  const later = reorder ? movedQueue(queue, item.id, 'later') : null;
  const move = (to: QueueMove, dragged = item.id) => {
    const next = movedQueue(queue, dragged, to);
    if (!next || busy) return;
    const landed = next.indexOf(dragged);
    setBusy(true);
    void actions.reorderQueued(sessionId, next).then((order) => {
      // The moved message may have a new id: put keyboard focus back on its handle at the place it landed.
      if (order) requestAnimationFrame(() => requestAnimationFrame(() => queuedHandle(sessionId, landed)?.focus()));
    }).finally(() => setBusy(false));
  };
  const onHandleKey = (e: React.KeyboardEvent) => {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    move(e.key === 'ArrowUp' ? 'earlier' : 'later');
  };
  const side = (e: React.DragEvent): 'above' | 'below' => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'above' : 'below'; };
  const queuedLabel = reorder ? `${SENDING.queue.position(at + 1, total)} · ${state}` : state;
  const queuedState = (
    <span data-queued-state className="min-w-0 truncate px-1 tabular-nums" {...(queuedTitle ? { 'aria-description': queuedTitle } : {})}>{queuedLabel}</span>
  );
  return (
    <div data-reveal-group="" data-queued data-queued-id={item.id} data-queued-session={sessionId} data-queue-pos={at >= 0 ? at : undefined} data-drop={drop ?? undefined} className={cn('group/q relative flex flex-col items-end gap-1', DROP_LINE, enter && 'animate-message-in')}
      {...(reorder ? {
        onDragOver: (e: React.DragEvent) => { if (!e.dataTransfer.types.includes(QUEUE_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDrop(side(e)); },
        onDragLeave: () => setDrop(null),
        onDrop: (e: React.DragEvent) => {
          setDrop(null);
          const raw = e.dataTransfer.getData(QUEUE_MIME);
          if (!raw) return;
          e.preventDefault();
          const from = JSON.parse(raw) as { sessionId?: string; id?: string };
          if (from.sessionId !== sessionId || !from.id) return;
          // ticket 415: lands where the gap was (the live reorder's result); the row under the pointer is the fallback.
          move((liveReorder.moved() ? liveReorder.result() : null) ?? (side(e) === 'above' ? { before: item.id } : { after: item.id }), from.id);
        },
      } : {})}>
      <div data-bubble data-queued-bubble data-testid="user-message" className="flex min-w-0 max-w-bubble-max flex-col gap-2 break-words rounded-xl bg-message px-4 py-2.5 text-read text-muted-foreground">
        <BubbleAttachments paths={item.images} names={item.imageNames} held={item.held === true} />
        <SentText text={item.text} muted />
        <PromptNote note={item.note} tone={item.noteTone} held={item.held === true} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
        <CorrectionChip sessionId={sessionId} messageId={item.id} text={item.text} queued seen={false} />
        <span data-reveal="" className="flex items-center transition-quick"><CopyMessageButton text={item.text} size="xs" /></span>
        {reorder ? (
          <span data-reveal="" data-queue-reorder className="flex items-center transition-quick">
            <Tooltip label={SENDING.queue.handle}>
              <button type="button" data-queue-handle draggable aria-label={SENDING.queue.handleLabel(at + 1, total)} disabled={busy}
                onKeyDown={onHandleKey}
                onDragStart={(e) => { e.dataTransfer.setData(QUEUE_MIME, JSON.stringify({ sessionId, id: item.id })); e.dataTransfer.effectAllowed = 'move';
                  // ticket 415: the other queued messages slide aside while this one is dragged.
                  liveReorder.begin({ items: () => [...document.querySelectorAll<HTMLElement>('[data-queued]')].filter((q) => q.dataset.queuedSession === sessionId), ids: (q) => q.dataset.queuedId ?? '', draggedId: item.id, axis: 'y' });
                }}
                onDragEnd={() => setDrop(null)}
                className="flex size-control-xs cursor-grab items-center justify-center rounded-md text-muted-foreground transition-quick hover:bg-hover hover:text-foreground active:cursor-grabbing focus-ring disabled:text-muted-foreground">
                <GripVertical aria-hidden className="size-icon-sm" />
              </button>
            </Tooltip>
            <IconButton label={SENDING.queue.moveEarlier} size="xs" variant="quiet" disabled={busy || !earlier} onClick={() => move('earlier')}><ArrowUp /></IconButton>
            <IconButton label={SENDING.queue.moveLater} size="xs" variant="quiet" disabled={busy || !later} onClick={() => move('later')}><ArrowDown /></IconButton>
          </span>
        ) : null}
        {/* ticket 839: every waiting line explains itself on hover, for every CLI: why it waits and what the keys do about it. */}
        {queuedTitle ? <Tooltip label={queuedTitle} className="min-w-0 max-w-full">{queuedState}</Tooltip> : queuedState}
        {behindCard ? (
          <>
            <Tooltip label={SENDING.blocked.skipQueuedDetail}><Button size="sm" variant="secondary" data-queued-skip="" disabled={busy} aria-description={SENDING.blocked.skipQueuedDetail} onClick={sendNow}>{SENDING.blocked.skipCard}</Button></Tooltip>
            {oneQuestion && textOnly && words.withdrawable ? (
              <Tooltip label={SENDING.blocked.answerQueuedDetail}><Button size="sm" variant="quiet" data-queued-answer="" disabled={busy} aria-description={SENDING.blocked.answerQueuedDetail} onClick={answerWith}>{SENDING.blocked.useAsAnswer}</Button></Tooltip>
            ) : null}
          </>
        ) : null}
        {nowOffered ? (
          <Tooltip label={SENDING.queuedNow.title}><Button size="sm" variant="quiet" data-queued-now={nowDue ? 'shown' : 'held'} aria-hidden={nowDue ? undefined : true} tabIndex={nowDue ? undefined : -1}
            className={cn(!nowDue && 'invisible')} disabled={busy || !nowDue} aria-description={SENDING.queuedNow.title} onClick={sendNow}>{SENDING.queuedNow.label}</Button></Tooltip>
        ) : null}
        {words.withdrawable || item.heldBy === 'host' ? (
          <span data-reveal="" data-reveal-faint="" className="inline-flex items-center gap-1 transition-quick">
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => withdraw(true)}>{SENDING.withdraw.edit}</Button>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => withdraw(false)}>{SENDING.withdraw.cancel}</Button>
          </span>
        ) : null}
        {/* ticket 839: every waiting line explains itself on hover, for every CLI: why it waits and what the keys do about it. */}
      </div>
      {statusAsk && wait !== null ? <StatusAnswer wait={wait} now={now} sessionId={sessionId} /> : null}
    </div>
  );
}

/**
 * ticket 689: a queued "status?" gets an answer at once, from the app's own live step list: the step that runs and for how long, the turn so far,
 * sub-agents and background jobs, and when the agent last said anything. It never interrupts; the message still goes to the agent.
 */
function StatusAnswer({ wait, now, sessionId }: { wait: QueueWait; now: number; sessionId: string }) {
  const c = SENDING.statusCard;
  const last = lastSignal(sessionId);
  const rows: Array<[string, string]> = [
    [c.step, wait.step !== null ? (wait.since !== null ? `${wait.step} · ${formatDuration(now - wait.since)}` : wait.step) : c.none],
    ...(wait.turnSince !== null ? [[c.turn, c.turnValue(formatDuration(now - wait.turnSince), wait.steps)] as [string, string]] : []),
    ...(wait.agents > 0 ? [[c.agents, String(wait.agents)] as [string, string]] : []),
    ...(wait.background > 0 ? [[c.background, String(wait.background)] as [string, string]] : []),
    ...(last !== undefined ? [[c.lastOutput, c.lastOutputValue(formatDuration(now - last))] as [string, string]] : []),
  ];
  return (
    <section data-status-answer aria-label={c.title} className="flex w-full max-w-bubble-max flex-col gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
      <h3 className="card-title">{c.title}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 tabular-nums">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{k}</dt>
            <Truncate data-status-row={k} className="text-foreground" text={v} />
          </div>
        ))}
      </dl>
      <p>{c.note}</p>
    </section>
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
  const prefix = item.self ? CHAT_SYNC.selfMarkerPrefix : CHAT_SYNC.markerPrefix;
  const label = item.restart
    ? RESTART_RESUME.copy.resumedMarker
    : item.note
    ? prefix
    : `${prefix} · ${plural(count, 'new message', 'new messages')}`;
  return (
    <ThreadMarker kind={item.self ? 'self' : 'synced'} label={label} foldId={`${item.id}:marker`} defaultOpen data={{ 'data-synced': '', 'data-synced-self': item.self ? '' : undefined }}>
      {item.note || item.fork ? (
        <div className="flex flex-col items-center gap-2 text-center">
          {item.note ? <p data-synced-note>{item.note}</p> : null}
          {item.fork ? (
            <div data-synced-fork className="flex flex-wrap items-center justify-center gap-2">
              <span><span className="font-medium text-foreground">{CHAT_SYNC.forkTitle}.</span> {CHAT_SYNC.forkDetail}</span>
              {item.branchable ? (
                <Button size="sm" variant="quiet" disabled={busy} onClick={() => { setBusy(true); void actions.keepChatBranch(sessionId, item.id).finally(() => setBusy(false)); }}>
                  {CHAT_SYNC.forkKeepChat}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </ThreadMarker>
  );
}

/**
 * A chat a CLI replay wrote twice: the repeated rows are left out of the view (nothing stored changes). One calm divider says so where
 * the first one was, and switches between that view and the transcript as stored.
 */
function RepairedDivider({ item, sessionId }: { item: Extract<TimelineItem, { kind: 'repaired' }>; sessionId: string }) {
  const toggle = useRawTranscript((s) => s.toggle);
  const c = TRANSCRIPT_REPAIR.copy;
  const label = item.raw ? c.showingRaw : c.hidden(item.hidden);
  return (
    <ThreadMarker kind="repaired" label={label} data={{ 'data-repaired': item.raw ? 'raw' : 'hidden' }}
      action={<Button size="sm" variant="quiet" onClick={() => toggle(sessionId)}>{item.raw ? c.hideRepeats : c.showRaw}</Button>}
      foldId={item.raw ? undefined : `${item.id}:why`} defaultOpen>
      {item.raw ? null : <p data-repaired-note className="text-center">{c.detail}</p>}
    </ThreadMarker>
  );
}

/** R3-37: one … beside the bubble (hover or focus). Edit and resend, and Rewind, live in it. */
function PromptMenu({ sessionId, promptId, text, editable, onEdit }: { sessionId: string; promptId: string; text: string; editable: boolean; onEdit: () => void }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const entries: MenuEntry[] = [
    { kind: 'item', id: 'copy', label: COPY_MESSAGE.label, onSelect: () => { void navigator.clipboard.writeText(text); } },
    ...(editable ? [{ kind: 'item' as const, id: 'edit', label: EDIT_PROMPT.edit, onSelect: onEdit }] : []),
    { kind: 'item', id: 'rewind', label: SHIP_UI.restoreHere, onSelect: () => useRewind.getState().open(sessionId, promptId) },
    { kind: 'item', id: 'remember', label: APP_MEMORY.copy.remember, onSelect: () => actions.openRemember({ text, sessionId, messageId: promptId, projectId: session?.projectId ?? null, agent: session?.kind ?? null, title: session?.title ?? null }) },
  ];
  return (
    <div data-prompt-actions data-reveal="" className="absolute right-full top-1/2 mr-1 flex -translate-y-1/2 items-center gap-0.5 transition-quick">
      <CopyMessageButton text={text} />
      <DropdownMenu label="Message actions" entries={entries}
        trigger={(p) => (
          <IconButton {...p} label="Message actions" size="sm" variant="quiet" data-testid="prompt-menu">
            <Ellipsis aria-hidden className="size-icon-sm" />
          </IconButton>
        )} />
    </div>
  );
}

/** ticket 839: has the agent written any reply text after the message `id`? */
export function repliedAfter(messages: readonly Message[], id: string): boolean {
  let after = false;
  for (const m of messages) {
    if (m.id === id) { after = true; continue; }
    if (after && m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.trim() !== '')) return true;
  }
  return false;
}

/**
 * A prompt the agent has read. ticket 149: prompts sent back to back (queued while Claude worked, answered together) sit close as
 * one group. ticket 199: one that was sent into a running turn and has since been read says "Seen" once (the CLI replayed it).
 */
function DeliveredPrompt({ item, sessionId, enter }: { item: UserItem; sessionId: string; enter: boolean }) {
  const seen = useIdx((s) => s.seenMidTurn[item.id] === true) || item.delivered === true;
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  // ticket 839: the last step of a mid-run message's life: the agent has written a reply since it reached it.
  const answered = useIdx((s) => seen && repliedAfter(s.messages[sessionId] ?? EMPTY_MESSAGES, item.id));
  // ticket 1183 (UX-31): a plain text prompt can be edited in its bubble and resent (not while the chat works; not one with files, review comments or a fix request).
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const [editing, setEditing] = useState(false);
  const editable = !working && item.held !== true && item.images.length === 0 && !item.reviewComments && !isFixRequest(item.text) && item.text.trim() !== '' && item.text.length < EDIT_PROMPT.maxChars;
  const seenTitle = answered ? MID_RUN.answeredTitle(sendingCopyFor(kind).name) : sendingCopyFor(kind).state.seen;
  const seenLabel = answered ? MID_RUN.answeredChip : MID_RUN.deliveredChip;
  // ticket 326: the 70% cap is on the column (a percentage of the full row, which is definite). It used to sit on the bubble inside
  // a shrink-to-fit column, so it resolved against the column the bubble itself sized and a short message got 70% of its own
  // width ("wtf man ?" on three lines). The Rewind button is absolutely placed beside the bubble: it takes no room from it.
  // ticket 1266: a first message that carries another agent's chat shows the "Continued in" mark with the carried part folded, then only what was asked.
  const carried = splitCarried(item.text);
  const shownText = carried ? carried.request : item.text;
  const row = (
    <div data-reveal-group="" data-user-row data-prompt-id={item.id} className={cn(PROMPT_ROW_CLASS, enter && 'animate-message-in')}>
      <div className={PROMPT_COLUMN_CLASS}>
        {item.agentNote ? <AgentNoteLine note={item.agentNote} /> : null}
        <div data-bubble data-testid="user-message" className={PROMPT_BUBBLE_CLASS}>
          {editing ? <EditPrompt sessionId={sessionId} promptId={item.id} text={item.text} onDone={() => setEditing(false)} /> : (
            <>
              <NotInEarlier><PromptMenu sessionId={sessionId} promptId={item.id} text={item.text} editable={editable} onEdit={() => setEditing(true)} /></NotInEarlier>
              {item.held === true ? null : <BubbleAttachments paths={item.images} names={item.imageNames} />}
              {item.reviewComments ? <ReviewCommentsBubble sessionId={sessionId} items={item.reviewComments} text={item.text} /> : isFixRequest(item.text) ? <FixRequestText text={item.text} /> : <SentText text={shownText} />}
              <PromptNote note={item.note} tone={item.noteTone} held={item.held === true} />
            </>
          )}
        </div>
        {item.via === 'phone' ? (
          <span data-origin={item.via} className="text-xs text-muted-foreground">
            {PROVENANCE.copy.sentFrom(PROVENANCE.copy.phone)}
          </span>
        ) : null}
        {isCorrection(item.text) ? <CorrectionChip sessionId={sessionId} messageId={item.id} text={item.text} queued={false} seen />
          : seen ? <Tooltip label={seenTitle}><span data-seen data-delivered={answered ? 'answered' : 'delivered'} aria-description={seenTitle} className="text-xs text-muted-foreground">{seenLabel}</span></Tooltip> : null}
      </div>
    </div>
  );
  return carried ? <div className="flex min-w-0 flex-col gap-transcript"><CarriedMarker sessionId={sessionId} parts={carried} images={item.images} />{shownText.trim() ? row : null}</div> : row;
}

function Row({ item, sessionId, latest, actionsInFlow, enter: enterProp }: RowProps) {
  const [enter] = useState(enterProp === true);
  const metered = useMetered(sessionId);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  // ticket 1177 1b-24: what a turn adds when it ends (time, cost, footer, answer actions) fades in; a row loaded from history does not.
  const wasLive = useRef(false);
  if ((item.kind === 'work' && item.live) || (item.kind === 'text' && item.streaming)) wasLive.current = true;
  const ended = wasLive.current;
  const inMaster = useInMasterChat();
  const rowProject = useIdx((s) => s.sessions[sessionId]?.projectId ?? null); // ticket 1587: a master's work-list answers are drawn as rows from the tool result
  switch (item.kind) {
    case 'synced':
      return <SyncedDivider item={item} sessionId={sessionId} />;
    case 'repaired':
      return <RepairedDivider item={item} sessionId={sessionId} />;
    case 'shell':
      return <ShellRunRow item={item} sessionId={sessionId} enter={enter} />;
    case 'user':
      if (item.paused) return <PausedRow item={item} sessionId={sessionId} />;
      if (item.queued) return <QueuedBubble item={item} sessionId={sessionId} enter={enter} />;
      return <DeliveredPrompt item={item} sessionId={sessionId} enter={enter} />;
    case 'work': {
      // ticket 926: a finished run with nothing in it (its steps were sub-agents, shown on their own rows) said a bare "Worked": no row.
      const bare = !item.live && item.entries.length === 0 && !item.durationMs && !item.fileCount && !item.footer && !item.turnEnd && !item.expected && !item.modelNote;
      const row = bare ? null : item.live ? <LiveWorkRow item={item} metered={metered} /> : <WorkRow item={item} now={0} metered={metered} sessionId={sessionId} ended={ended} />;
      // ticket 1587 slice 5: the rows of the master's own idx_work_find / idx_work_list calls, from the stored tool result (never the prose).
      const calls = inMaster ? item.entries.flatMap((e) => (e.kind === 'tool' ? [e.call] : [])) : [];
      const found = calls.some((c) => isWorkResultTool(c.name)) ? <MasterResults projectId={rowProject} calls={calls} /> : null;
      const body = found ? <div className="flex min-w-0 flex-col gap-2">{row}{found}</div> : row;
      return item.lead ? <div className="flex min-w-0 flex-col gap-1"><TurnAuthor sessionId={sessionId} lead={item.lead} />{body}</div> : body;
    }
    case 'text':
      return item.lead ? <div className="flex min-w-0 flex-col gap-1"><TurnAuthor sessionId={sessionId} lead={item.lead} /><TextRow item={item} sessionId={sessionId} latest={latest} inFlow={actionsInFlow === true} ended={ended} /></div> : <TextRow item={item} sessionId={sessionId} latest={latest} inFlow={actionsInFlow === true} ended={ended} />;
    case 'files':
      return <TurnEndCard sessionId={sessionId} messageId={item.messageId} files={item.files} diffAvailable={item.diff} source={item.source} unknownEdits={item.files.length === 0} lean={item.chipped === true} enter={enter} />;
    case 'findings':
      return <FindingsList findings={item.findings} />;
    case 'summary':
      return <SummaryRow id={item.id} summary={item.summary} />;
    case 'agent':
      // Sub-agents are drawn as the one block of their reply (Transcript groups them); the live line still reads these items.
      return null;
    case 'notice':
      if (item.id.startsWith(UNACTED_TURN.idPrefix)) return <UnactedRow sessionId={sessionId} promptId={item.id.slice(UNACTED_TURN.idPrefix.length)} />;
      if (item.id.startsWith(HELPER_JOBS_PREFIX)) return <HelperJobsLine title={item.part.title} sessionId={sessionId} />;
      if (item.part.childResult) return <ChildResultRow part={{ ...item.part, childResult: item.part.childResult }} sessionId={sessionId} />;
      if (item.part.approval) return <ApprovalRow part={{ ...item.part, approval: item.part.approval }} id={item.id} repeat={item.repeat} />;
      if (item.part.fresh) return <FreshStartRow part={{ ...item.part, fresh: item.part.fresh }} id={item.id} />;
      if (item.part.decision) return <DecisionRow part={{ ...item.part, decision: item.part.decision }} id={item.id} sessionId={sessionId} />;
      if (item.part.awayChoice) return <AwayChoiceRow part={{ ...item.part, awayChoice: item.part.awayChoice }} sessionId={sessionId} />;
      if (item.part.bypassOffer) return <BypassOfferRow part={{ ...item.part, bypassOffer: item.part.bypassOffer }} sessionId={sessionId} messageId={item.id.replace(/-notice$/, '')} />;
      if (item.part.kind === 'restarted') return <RestartedRow sessionId={sessionId} messageId={item.id.replace(/-notice$/, '')} title={item.part.title} detail={item.part.detail} />;
      return item.part.kind === 'stopped' ? <StoppedRow sessionId={sessionId} messageId={item.id.replace(/-notice$/, '')} title={item.part.title} /> : <NoticeRow id={item.id} part={item.part} group={item.group} repeat={item.repeat} sessionId={sessionId} />;
  }
}

type TextItem = Extract<TimelineItem, { kind: 'text' }>;

function TextRow({ item, sessionId, latest, inFlow = false, ended = false }: { item: TextItem; sessionId: string; latest: boolean; inFlow?: boolean; ended?: boolean }) {
  const stopRaw = useIdx((s) => (s.sessions[sessionId]?.status === 'error' ? s.sessions[sessionId]?.lastError ?? '' : ''));
  // ticket 739: the agent's "Expected: …" line is shown as a chip on the Worked line, not in the reply. Display only: the stored text, Copy and the
  // answer's markdown are untouched. A reply that is only that line is shown as written, never hidden.
  const stripped = useMemo(() => withoutExpectation(item.text), [item.text]);
  const text = stripped.trim() === '' ? item.text : stripped;
  if (stripped.trim() === '' && !item.answer) return null;
  if (stopRaw && echoesStopError(text, stopRaw)) return null;
  // Only a reply that is streaming fades in. A row that mounts finished (a whole answer arriving at once,
  // history, switching sessions) renders at full opacity: `stream-in` starts from 0 on every mount.
  return item.answer ? (
    // Polish A: keyed apart from the streaming row, so a finished reply is a new element, not the streamed one
    // reshaped in place (which the browser counted as a layout shift of the whole reply).
    <div data-reveal-group="" key="answer" data-answer data-quote-source className="group/answer relative min-w-0 max-w-full">
      {/* ticket 940: the answer shows in full (Settings ▸ Show long answers in full); only a very large one folds (display only; Copy answer keeps all of it). */}
      <ReplyBody id={`${item.id}:rest`} text={text} />
      {item.sent ? <SentCalls calls={item.sent} /> : null}
      <NotInEarlier><ResultBlock sessionId={sessionId} itemId={item.id} answer={item.answer} latest={latest} /></NotInEarlier>
      <NotInEarlier><AnswerActions sessionId={sessionId} answer={item.answer} latest={latest} inFlow={inFlow} ended={ended} /></NotInEarlier>
    </div>
  ) : (
    <div key="text" data-quote-source data-streaming={item.streaming || undefined} data-interim={item.interim || undefined} className={cn('min-w-0 max-w-full', item.streaming && 'stream-in')}>
      {item.streaming ? <StreamingMarkdown text={text} /> : <Markdown text={text} />}
      {item.sent ? <SentCalls calls={item.sent} /> : null}
      {/* Polish A: the answer's action row is held while it streams, so the reply does not grow (and the rows
          around it do not move) at the moment it finishes and the actions appear. Same height as AnswerActions. */}
      {item.streaming ? <div aria-hidden data-testid="answer-actions-slot" className="mt-1 h-control-sm" /> : null}
    </div>
  );
}

/** The drag handle of the queued row that landed at `pos` in this chat, not a queued row of another chat at the same place. */
export function queuedHandle(sessionId: string, pos: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-queued-session="${CSS.escape(sessionId)}"][data-queue-pos="${pos}"] [data-queue-handle]`);
}

/** Value equality for the item kinds whose content is plain; work/files rows rely on the timeline's per-turn reuse. */
export function sameRow(a: TimelineItem, b: TimelineItem): boolean {
  if (a === b) return true;
  if (a.kind === 'text' && b.kind === 'text') {
    return a.id === b.id && a.text === b.text && a.streaming === b.streaming && a.interim === b.interim
      && a.answer?.markdown === b.answer?.markdown && a.answer?.promptId === b.answer?.promptId && a.answer?.usage === b.answer?.usage && a.answer?.sameModel === b.answer?.sameModel && a.answer?.timeShown === b.answer?.timeShown && JSON.stringify(a.answer?.changed) === JSON.stringify(b.answer?.changed) && a.sent === b.sent && a.lead === b.lead;
  }
  if (a.kind === 'user' && b.kind === 'user') return a.id === b.id && a.queued === b.queued && a.queuedAs === b.queuedAs && a.heldBy === b.heldBy && a.queuePosition === b.queuePosition && a.paused?.reason === b.paused?.reason && a.paused?.resumeAt === b.paused?.resumeAt && a.note === b.note && a.noteTone === b.noteTone && a.held === b.held && a.text === b.text && a.delivered === b.delivered && a.via === b.via && a.images.join('\n') === b.images.join('\n') && (a.imageNames ?? []).join('\n') === (b.imageNames ?? []).join('\n') && a.reviewComments === b.reviewComments && a.agentNote === b.agentNote;
  if (a.kind === 'notice' && b.kind === 'notice') return a.id === b.id && a.part === b.part && a.group === b.group && a.repeat === b.repeat;
  if (a.kind === 'shell' && b.kind === 'shell') return a.id === b.id && a.part === b.part && a.call === b.call;
  if (a.kind === 'repaired' && b.kind === 'repaired') return a.id === b.id && a.hidden === b.hidden && a.raw === b.raw;
  if (a.kind === 'synced' && b.kind === 'synced') return a.id === b.id && a.count === b.count && a.note === b.note && a.fork === b.fork && a.branchable === b.branchable && a.self === b.self;
  if (a.kind === b.kind && (a.kind === 'work' || a.kind === 'agent' || a.kind === 'files' || a.kind === 'summary' || a.kind === 'findings')) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

/** One transcript row. Memoised: while a reply streams only the rows of the live turn re-render. */
export const TranscriptRow = memo(Row, (prev, next) => prev.sessionId === next.sessionId && prev.latest === next.latest && prev.actionsInFlow === next.actionsInFlow && sameRow(prev.item, next.item));
