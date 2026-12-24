// Red (danger) is only for Failed and High risk rows, each with a word and a shape.
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { plainStop } from '../lib/plainError';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { APPROVALS, JOB_FAILURE, LIMIT_REACHED, REPLY_CARD } from '#config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { Ellipsis } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { isEditableTarget } from '../lib/dom';
import { focusIsIdle, guardKeyboard, useArmed, useSwapGuard } from '../chat/cardFocus';
import { parseQuestions } from '../chat/toolSteps';
import type { Permission } from '../host/rpc';
import type { NeedsYouEntry } from '../store/attention';
import { useActions, useClient, useIdx } from '../store/context';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { useSnoozeOps } from '../store/useSnooze';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, DropdownMenu, IconButton, Input, Kbd, type MenuEntry, Skeleton, StatusGlyph, TextLink, toast, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';
import { decisionOfTarget, useAnswered } from './answered';
import { askText, needsAsk, type NeedsKind, riskTier, singleQuestion } from './inboxModel';
import { StallActions } from '../work/StallActions';
import { handoffText } from './handoff';
import { isLimitText } from '../accounts/limitText';
import { LimitLine, LimitSwitch, useCanSwitchAgent } from './LimitNeeds';
import { ApprovalCard } from '../approval/ApprovalCard';
import { useJobFailureActions } from '../chat/BackgroundWork';
import { KEYS, useAgentName } from '../approval/parts';
import { CardFrame } from '../approval/CardFrame';

const C = HOME_PAGE.copy;

/** Where the row asks the person: the rail colour, the chip word and its shape, and the line under it. */
function Chip({ word, tone, glyph }: { word: string; tone: 'calm' | 'medium' | 'high'; glyph: 'approval-safe' | 'approval' | 'approval-serious' | 'answer' | 'plan' | 'error' | 'limit' }) {
  return (
    <span data-testid="risk-chip" className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs font-medium', tone === 'high' ? 'text-danger-text' : tone === 'medium' ? 'text-attn-text' : 'text-muted-foreground')}>
      <StatusGlyph kind={glyph} label={word} />{word}
    </span>
  );
}

function Options({ permission, active, onOpen }: { permission: Permission; active: boolean; onOpen(): void }) {
  const actions = useActions();
  const q = singleQuestion(permission);
  const armed = useArmed(permission.id);
  const options = (q?.options ?? []).slice(0, 4);
  const send = (label: string): void => {
    if (!q) return;
    const row = (document.activeElement instanceof Element ? document.activeElement.closest('[data-testid="inbox-row"]') : null) ?? document.querySelector(`[data-testid="inbox-row"][data-session="${permission.sessionId}"]`);
    useAnswered.getState().note(permission.sessionId, 'allow', row instanceof HTMLElement ? row.offsetHeight : 0, label);
    void actions.answerPermission(permission.sessionId, permission.id, 'allow', { answers: { [q.question]: label } });
  };
  const live = useRef(send);
  live.current = send;
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent): void => {
      if (!armed() || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      if (!focusIsIdle() && !(e.target instanceof Element && e.target.closest('[data-home-page]'))) return;
      const i = Number(e.key) - 1;
      const o = Number.isInteger(i) ? options[i] : undefined;
      if (o) { e.preventDefault(); live.current(o.label); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, permission.id, options.length]);
  return (
    <div className="mt-1 flex flex-col gap-2">
      <ul className="flex flex-col gap-1">
        {options.map((o, i) => (
          <li key={o.label}>
            <Button variant="secondary" size="md" data-testid="inbox-option" aria-keyshortcuts={String(i + 1)} onClick={guardKeyboard(armed, () => send(o.label))} className="w-full min-w-0 justify-start">
              <Kbd keys={String(i + 1)} className="shrink-0" />
              <span className="shrink-0 font-medium">{o.label}</span>
              {o.description ? <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">{o.description}</span> : null}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="secondary" data-testid="inbox-open" onClick={onOpen}>{C.openChat}</Button>
      </div>
    </div>
  );
}

export interface NeedsRowProps { entry: NeedsYouEntry; /** The project name shows only when the waiting requests come from more than one project. */ showProject?: boolean; /** This row holds the page's one filled button (the keyboard row, else the first). */ primary?: boolean; kind: NeedsKind; now: number; active: boolean; /** Number keys answer this card. False when selection landed here on its own after another card was answered. */ listen?: boolean; /** ticket 1889: no ⋯ menu (inside a popover, a press on a menu item would close the popover first). */ noMenu?: boolean; /** The list just changed shape: answer buttons and keys are off for the arming window. */ disarmed?: boolean; /** The row joined the list after the page opened: it rises in once. */ arrived?: boolean; onCopied(ok: boolean): void }

export const NeedsRow = memo(function NeedsRow({ entry, kind, now, active, listen = true, disarmed = false, arrived = false, showProject = true, primary = true, noMenu = false, onCopied }: NeedsRowProps) {
  const actions = useActions();
  const client = useClient();
  const snooze = useSnoozeOps();
  const [reply, setReply] = useState('');
  const { session, sessionId, projectId, waiting } = entry;
  const project = useIdx((s) => s.projects[projectId]);
  const agent = useAgentName(sessionId);
  const request = waiting.requests[0];
  const more = waiting.requests.length - 1;
  // ticket 1880: a newer request in the same chat takes this card's place; a press aimed at the old one must not answer it.
  const swap = useSwapGuard(request?.id);
  // ticket 371: a question left waiting when its chat stopped says so here ("Stopped · question waiting"); one click resumes it in the chat.
  const stoppedWords = useIdx((s) => (isChatStopped(s, sessionId) && waiting.cause !== 'quiet' && waiting.cause !== 'unsent' ? stoppedRailLabel(waiting.cause) : null)) || null;
  const tier = request && (kind === 'tool' || kind === 'edit') ? riskTier(request) : null;
  const open = (): void => void actions.openChat(projectId, sessionId);
  const [menu, setMenu] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!active) return;
    root.current?.scrollIntoView({ block: 'nearest' });
    // Focus goes to the row's container, never to an answer button, and only when nothing else has it, or when it sits on another control of this page
    // (a key press selected this card, so the 1 / 2 / 3 that follow must reach it, not the button that had focus).
    const a = document.activeElement;
    const onPage = a instanceof Element && a.closest('[data-home-page]') !== null && !isEditableTarget(a) && a.closest('[data-permission-card]') === null;
    if (focusIsIdle() || onPage) (root.current?.querySelector<HTMLElement>('[data-permission-card]') ?? root.current)?.focus({ preventScroll: true, focusVisible: false });
  }, [active]);
  const note = useAnswered((s) => s.note);
  const heldHeight = useAnswered((s) => s.by[sessionId]?.height ?? 0);
  const clear = useAnswered((s) => s.clear);
  // A pointer answer is noted from the click. A key never clicks, so the row would vanish and the selection would fall onto the next card.
  useEffect(() => {
    if (!active || !listen) return;
    const h = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      const card = root.current?.querySelector('[data-testid="approval-card"]');
      if (!card) return;
      const state = card.getAttribute('data-state');
      const risk = card.getAttribute('data-risk-level');
      const commits = e.key === KEYS.deny || (e.key === KEYS.allow && (state === 'confirm' || state === 'undo' || (state === 'idle' && risk === 'safe')));
      if (!commits || state === 'review') return;
      note(sessionId, e.key === KEYS.deny ? 'deny' : 'allow', root.current?.offsetHeight ?? 0);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [active, listen, note, sessionId]);
  const copy = (text: string): void => {
    if (!navigator.clipboard?.writeText) { onCopied(false); return; }
    void navigator.clipboard.writeText(text).then(() => onCopied(true), () => onCopied(false));
  };
  const entries = (): MenuEntry[] => [
    { kind: 'item', id: 'open-chat', label: C.openChat, onSelect: open },
    ...(request && (kind === 'tool' || kind === 'edit') ? [{ kind: 'item', id: 'copy-command', label: C.copyCommand, onSelect: () => copy(askText(request)) } satisfies MenuEntry] : []),
    { kind: 'item', id: 'copy-handoff', label: C.copyHandoff, keys: 'h', onSelect: () => copy(handoffText(session, project)) },
    { kind: 'item', id: 'snooze', label: ATTENTION_INBOX.copy.snooze, onSelect: () => snooze.preset(sessionId, ATTENTION_INBOX.snoozePreset) },
  ];
  const q = request && kind === 'question' ? singleQuestion(request) : null;
  const first = request && (kind === 'questions' || kind === 'plan' || kind === 'form')
    ? (kind === 'plan' ? (typeof (request.input as { plan?: unknown } | null)?.plan === 'string' ? ((request.input as { plan: string }).plan.split('\n').find((l) => l.trim() !== '') ?? '') : '')
      : kind === 'form' ? (request.title ?? request.elicitation?.message ?? '') : (parseQuestions(request.input)[0]?.question ?? ''))
    : '';
  // ticket 1328: the card title uses the card's width: the full first message when the short name was cut, two lines before it is cut here.
  const label = sessionLabel(session);
  const cardTitle = session.titleFull && /(…|\.\.\.)$/.test(label) ? session.titleFull : label;
  const stated = waiting.attention?.summary ?? plainStop(session.lastError);
  // A failed background job that needs the person has its own three choices (the item carries the job it is about).
  const failedJob = kind === 'error' ? waiting.attention?.jobId : undefined;
  const jobActs = useJobFailureActions(sessionId, failedJob ?? '', waiting.attention?.jobName ?? stated);
  // ticket 1328: a chat stopped at a usage limit is not a failure: amber, "Limit reached", the reset time, and Switch agent on the card.
  const limitStop = kind === 'error' && isLimitText(session.lastError);
  const canSwitchAgent = useCanSwitchAgent(sessionId) && limitStop;
  const capture = (e: { target: EventTarget | null; stopPropagation(): void; preventDefault(): void }): void => {
    // The list just changed shape: a press aimed at the old row must not reach whatever moved under it.
    if (disarmed && (e.target as Element).closest?.('button')) { e.stopPropagation(); e.preventDefault(); return; }
    swap.block(e);
    if (swap.swapped()) return;
    const d = decisionOfTarget(e.target);
    // The row's height at the press: the answered row keeps it, so the card below stays where the pointer is.
    if (d) note(sessionId, d, root.current?.offsetHeight ?? 0);
    else if ((e.target as Element).closest?.('[data-testid="approval-undo"]')) clear(sessionId);
  };
  /** "Not ready yet", not "disabled": the buttons keep their look and a thin bar fills under the row for the arming window. */
  const arming = disarmed ? <span aria-hidden data-testid="row-arming" className="arming-bar pointer-events-none absolute inset-x-5 bottom-0 h-0.5 rounded-full bg-foreground/30" style={{ animationDuration: `${APPROVALS.armMs}ms` }} /> : null;
  const menuNode = <DropdownMenu label={C.menu} entries={menu ? entries() : []} anchorRef={anchor} open={menu} onOpenChange={setMenu} />;
  if (kind === 'quiet' || kind === 'unsent') {
    return (
      <li ref={root} data-testid="inbox-row" data-session={sessionId} data-kind={kind} data-active={active || undefined} tabIndex={-1} className={cn('group/row relative flex flex-col rounded-lg', !active && 'outline-none', active && 'row-current', arrived && 'rail-in')}>
        <CardFrame tier="medium" variant="row" className="flex flex-col gap-1">
          <div className="flex min-h-6 min-w-0 items-center gap-2 type-meta text-muted-foreground">
            {showProject ? <span data-testid="row-project" className="max-w-1/3 shrink-0 truncate">{placeOf(project) || C.noProject}</span> : null}
            <CliMark session={session} surface="panel" />
            <TextLink tone="inherit" data-testid="row-title" onClick={open} className="block min-w-0 flex-1 text-left text-foreground no-underline hover:underline"><span className="card-title line-clamp-2 min-w-0">{sessionLabel(session)}</span></TextLink>
          </div>
          <p data-testid="row-ask" className="text-sm text-foreground">{needsAsk(waiting, kind, null)}</p>
          <StallActions entry={entry} />
        </CardFrame>
      </li>
    );
  }
  if ((kind === 'tool' || kind === 'edit') && request) {
    // Lane A's row form is the whole card (head, risk chip and consequence, command, answer slots, undo / confirm / review states).
    return (
      <li ref={root} data-testid="inbox-row" data-session={sessionId} data-kind={kind} data-risk={tier ?? undefined} data-active={active || undefined} data-disarmed={disarmed || undefined} aria-busy={disarmed || undefined} tabIndex={-1} style={heldHeight > 0 ? { minHeight: heldHeight } : undefined} onClickCapture={capture} onPointerDownCapture={(e) => { swap.block(e); if (disarmed && (e.target as Element).closest('button')) { e.stopPropagation(); e.preventDefault(); } }}
        data-reveal-group="" className={cn('group/row relative flex flex-col gap-1 rounded-lg', !active && 'outline-none', active && 'row-current', arrived && 'rail-in', disarmed && '[&_button]:cursor-progress')}>
        <ApprovalCard key={request.id} permission={request} variant="row" active={active && listen && !disarmed} showProject={showProject} />
        {more > 0 ? <Button variant="quiet" size="sm" data-testid="row-more" onClick={open} className="ml-3 self-start">{C.moreInChat(more)}</Button> : null}
        {noMenu ? null : <Tooltip label={C.menu} className="absolute top-4 right-4">
          <IconButton data-reveal="" size="xs" label={C.menu} data-row-menu aria-haspopup="menu" aria-expanded={menu} className="transition-quick"
            onClick={(e) => { anchor.current = e.currentTarget; setMenu(true); }}><Ellipsis aria-hidden /></IconButton>
        </Tooltip>}
        {arming}
        {menuNode}
      </li>
    );
  }
  return (
    <li ref={root} data-testid="inbox-row" data-session={sessionId} data-kind={kind} data-risk={tier ?? undefined} data-active={active || undefined} data-disarmed={disarmed || undefined} tabIndex={-1}
      onClickCapture={capture} onPointerDownCapture={swap.block}
      data-reveal-group="" className={cn('group/row relative flex flex-col rounded-lg transition-quick', !active && 'outline-none', active && 'row-current', arrived && 'rail-in', disarmed && '[&_button]:cursor-progress')}>
      {/* ticket 1259: the same card family as an approval: raised, the amber stripe (red for a failure), who asks and what kind in a small line, a plain title. */}
      <CardFrame tier={kind === 'error' && !limitStop ? 'high' : 'medium'} variant="row" className="flex flex-col gap-1">
      {arming}
      <div className="flex min-h-6 min-w-0 items-center gap-2 type-meta text-muted-foreground">
        {kind === 'question' ? (
          // ticket 1259: like the small line of an approval: who asks · what kind · where · which chat. The question itself is the title below.
          <span data-kicker className="flex min-w-0 flex-1 items-center gap-1.5 group-label">
            <span className="shrink-0 text-muted-foreground">{agent}</span><span aria-hidden className="text-muted-foreground">·</span>
            <Chip word={PHONE_V2.copy.risk.question} tone="medium" glyph="answer" />
            {showProject ? <span aria-hidden className="text-muted-foreground">·</span> : null}
            {showProject ? <span data-testid="row-project" className="max-w-1/3 shrink-0 truncate text-muted-foreground">{placeOf(project) || C.noProject}</span> : null}
            <span aria-hidden className="text-muted-foreground">·</span>
            <TextLink tone="inherit" data-testid="row-title" onClick={open} className="min-w-0 truncate text-muted-foreground no-underline hover:text-foreground hover:underline">{sessionLabel(session)}</TextLink>
          </span>
        ) : null}
        {kind !== 'question' && showProject ? <span data-testid="row-project" className="max-w-1/3 shrink-0 truncate">{placeOf(project) || C.noProject}</span> : null}
        {kind !== 'question' ? <CliMark session={session} surface="panel" /> : null}
        {kind !== 'question' ? <TextLink tone="inherit" data-testid="row-title" onClick={open} className="block min-w-0 flex-1 text-left text-foreground no-underline hover:underline"><span className="card-title line-clamp-2 min-w-0 text-pretty">{cardTitle}</span></TextLink> : null}
        <Tooltip bare label={new Date(entry.since).toLocaleString()}><time data-reveal-rest="" data-testid="row-age" className="inline-flex h-6 shrink-0 items-center self-start text-sm tabular-nums transition-quick" dateTime={new Date(entry.since).toISOString()} aria-description={new Date(entry.since).toLocaleString()}>{formatAge(Math.max(0, now - entry.since))}</time></Tooltip>
        {noMenu ? null : <Tooltip label={C.menu} className="absolute top-4 right-4">
          <IconButton data-reveal="" size="xs" label={C.menu} data-row-menu aria-haspopup="menu" aria-expanded={menu} className="transition-quick"
            onClick={(e) => { anchor.current = e.currentTarget; setMenu(true); }}><Ellipsis aria-hidden /></IconButton>
        </Tooltip>}
      </div>
      {stoppedWords ? <p data-testid="row-stopped" className="type-meta text-muted-foreground">{stoppedWords}</p> : null}
      {kind === 'question' && request && q ? (
        <>
          <p data-testid="row-ask" className="approval-title text-pretty">{q.question}</p>
          <Options key={request.id} permission={request} active={active && !disarmed} onOpen={open} />
        </>
      ) : kind === 'loading' ? (
        <div data-testid="row-loading" role="status" aria-label={C.loadingRequest} className="flex flex-col gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-7 w-24 self-end" /></div>
      ) : (
        <>
          {kind === 'terminal' ? null : (
            <div className="flex items-center gap-2">
              <Chip word={limitStop ? LIMIT_REACHED.copy.inboxChip : kind === 'error' ? C.failedChip : kind === 'plan' ? PHONE_V2.copy.risk.plan : PHONE_V2.copy.risk.question}
                tone={kind === 'error' && !limitStop ? 'high' : 'medium'} glyph={limitStop ? 'limit' : kind === 'error' ? 'error' : kind === 'plan' ? 'plan' : 'answer'} />
            </div>
          )}
          {limitStop ? <LimitLine sessionId={sessionId} lastError={session.lastError} /> : (kind === 'error' ? stated : kind === 'terminal' ? stated : first) ? <p data-testid="row-ask" className="line-clamp-2 text-sm text-foreground">{kind === 'error' || kind === 'terminal' ? stated : first}</p> : null}
          {kind === 'terminal' && waiting.cause === 'question' ? (
            <div className="mt-1 flex items-center gap-2">
              <Input data-testid="inbox-reply" aria-label="Reply" placeholder="Reply…" value={reply} size="sm" className="min-w-0 flex-1"
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                  const text = reply.trim();
                  if (!text) return;
                  e.preventDefault();
                  setReply('');
                  void client.call('session.send', { sessionId, text, attachments: [] }).catch((err: unknown) => toast({ title: REPLY_CARD.failed, description: err instanceof Error ? err.message : String(err), tone: 'error' }));
                }} />
              <Button size="sm" variant="secondary" data-testid="inbox-reply-send" onClick={() => {
                const text = reply.trim();
                if (!text) return;
                setReply('');
                void client.call('session.send', { sessionId, text, attachments: [] }).catch((err: unknown) => toast({ title: REPLY_CARD.failed, description: err instanceof Error ? err.message : String(err), tone: 'error' }));
              }}>Send</Button>
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            {canSwitchAgent ? <LimitSwitch sessionId={sessionId} projectId={projectId} primary={primary} /> : null}
            {failedJob ? (
              <>
                <Button size="sm" variant="secondary" data-testid="job-tell" onClick={() => void jobActs.tellAgent()}>{JOB_FAILURE.copy.tellAgent}</Button>
                <Button size="sm" variant="secondary" data-testid="job-log" onClick={() => void jobActs.viewLog()}>{JOB_FAILURE.copy.viewLog}</Button>
                <Button size="sm" variant="quiet" data-testid="job-dismiss" onClick={jobActs.dismiss}>{JOB_FAILURE.copy.dismiss}</Button>
              </>
            ) : (
              <Button size="sm" variant={primary && kind !== 'error' ? 'primary' : 'secondary'} data-testid="inbox-open" onClick={open}>
                {kind === 'plan' ? C.openPlan : kind === 'questions' || kind === 'form' ? C.answer : C.openChat}
              </Button>
            )}
          </div>
        </>
      )}
      {more > 0 ? <Button variant="quiet" size="sm" data-testid="row-more" onClick={open} className="self-start">{C.moreInChat(more)}</Button> : null}
      </CardFrame>
      {menuNode}
    </li>
  );
});
