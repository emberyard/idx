import { HOME_PAGE } from '@idx/protocol/config-home';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { JOB_FAILURE, WORDS } from '#config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { FileText, X } from 'lucide-react';
import { type ReactNode, memo, useContext, useRef } from 'react';
import { isLimitText } from '../accounts/limitText';
import { RiskLabel } from '../approval/CardFrame';
import { useAgentName } from '../approval/parts';
import { riskHint } from '../approval/riskWord';
import { useJobFailureActions } from '../chat/BackgroundWork';
import { useSwapGuard } from '../chat/cardFocus';
import { isChatStopped, stoppedRailLabel } from '../chat/stoppedAsk';
import { str } from '../chat/toolSteps';
import { cn } from '../lib/cn';
import { ageWords, plainWhen } from '../lib/format';
import { plainStop } from '../lib/plainError';
import type { NeedsYouEntry } from '../store/attention';
import { useIdx } from '../store/context';
import { causeOf } from '../store/needsYou';
import { RowMark } from '../sidebar/marks';
import { Button, type MenuEntry, Tooltip } from '../ui';
import { CARD_BUTTON } from '../ui/cardButton';
import { useStallSteps } from '../work/useStallSteps';
import type { FeedItem } from './inboxFeed';
import { askText, firstAsked, needsAsk, type NeedsKind, riskTier } from './inboxModel';
import { BesideContext, InboxRow, type InboxRowProps, Joined, RowKind, RowLine, rowTitle, usePlace } from './InboxRow';
import { LimitNeeds } from './LimitNeeds';
import { RowAnswer } from './RowAnswer';

const C = HOME_PAGE.copy;
const L = C.list;
const W = WORDS.inbox;

/** A row's buttons: the card look; closer sides while the list stands beside the reader. */
const useLook = (): string => (useContext(BesideContext) ? `${CARD_BUTTON} px-2!` : CARD_BUTTON);

export interface NeedsRowProps {
  entry: NeedsYouEntry; kind: NeedsKind; now: number; selected: boolean;
  /** Its chat is open beside the list: the card there answers, so the row shows no buttons. */
  open: boolean;
  /** The list just changed shape: answer buttons are off for the arming window. */
  disarmed: boolean;
  /** The row joined the list after the page opened: it rises in once. */
  arrived: boolean;
  onPick(sessionId: string, key: boolean): void;
  /** The way to the whole request, question or plan: its chat, beside the list or in its place. */
  onWhole(sessionId: string): void;
}

/**
 * ticket 2035: a chat that waits on the person: what it waits for in one line, with the whole command, and the answer on the row. Allow stands on the
 * row only when ALL of the command is: one request, one line, no longer than a row can hold. Every other request is answered on its card.
 */
export const NeedsRow = memo(function NeedsRow({ entry, kind, now, selected, open, disarmed, arrived, onPick, onWhole }: NeedsRowProps) {
  const { session, sessionId, projectId, waiting } = entry;
  const look = useLook();
  const place = usePlace(projectId);
  const agent = useAgentName(sessionId);
  const stopped = useIdx((s) => isChatStopped(s, sessionId));
  const stall = useStallSteps(entry);
  const request = firstAsked(waiting.requests);
  const others = waiting.requests.length - 1;
  // ticket 1880: another request can take this row just before a click lands.
  const swap = useSwapGuard(request?.id);
  const stated = waiting.attention?.summary ?? (session.restartInterrupt?.held === 'terminal' ? L.askTerminal : plainStop(session.lastError));
  const ask = needsAsk(waiting, kind, stated);
  // A failed background task that needs the person has its own three choices (the item carries the task it is about).
  const failedJob = kind === 'error' ? waiting.attention?.jobId : undefined;
  const job = useJobFailureActions(sessionId, failedJob ?? '', waiting.attention?.jobName ?? stated ?? '');
  const whole = (): void => onWhole(sessionId);
  const row = (line: ReactNode, answers: ReactNode, more: Partial<InboxRowProps> = {}) => (
    <InboxRow testId="home-needs-line" sessionId={sessionId} rail="needs" mark={<RowMark kind="needs" label={W.needs} />} title={rowTitle(session)}
      hover={[rowTitle(session), place, plainWhen(entry.since, now)].join(' · ')} selected={selected}
      end={<time data-testid="row-age" dateTime={new Date(entry.since).toISOString()}>{ageWords(now - entry.since)}</time>}
      answers={open ? null : answers} onPick={(key) => onPick(sessionId, key)} {...more}>{line}</InboxRow>
  );
  const button = (label: string, run: () => void, id = 'home-answer') => <Button size="sm" variant="secondary" className={look} data-testid={id} onClick={run}>{label}</Button>;
  const item = (id: string, label: string, run: () => void, icon?: typeof X, tooltip?: string): MenuEntry => ({ kind: 'item', id, label, onSelect: run, ...(icon ? { icon } : {}), ...(tooltip ? { tooltip } : {}) });
  const waits = stopped && waiting.cause !== 'quiet' && waiting.cause !== 'unsent' ? stoppedRailLabel(request ? causeOf(request) : waiting.cause) : null;
  const more = others > 0 ? C.moreInChat(others) : null;

  const body = (): ReactNode => {
    if (request && (kind === 'tool' || kind === 'edit')) {
      const tier = riskTier(request);
      const command = request.tool === 'Bash' ? str(request.input, 'command')?.trim() ?? null : null;
      const lines = command?.split(/\r\n|[\r\n\u2028\u2029]/) ?? [];
      // Marks that do not print (or turn the reading order round) could hide part of it: then it is read on its card.
      const wholeHere = command !== null && command !== '' && lines.length === 1 && command.length <= HOME_PAGE.rowCommandChars && !/[\p{Cc}\p{Cf}]/u.test(command);
      const can = tier === 'high' ? 'review' : wholeHere && others === 0 && !stopped ? 'allow' : 'whole';
      // ticket 2023: a High command is read whole on its row (very long: it scrolls), never cut.
      const text = command === null ? askText(request) : tier === 'high' || wholeHere ? command : lines[0]!.slice(0, HOME_PAGE.rowCommandChars);
      const left = command === null || tier === 'high' || wholeHere ? null : lines.length > 1 ? L.moreLines(lines.length - 1) : '…';
      const long = tier === 'high' && (lines.length > 1 || text.length > HOME_PAGE.rowCommandChars);
      const code = <code data-testid="home-ask" data-whole={left === null || undefined} className={long ? 'mt-0.5 block max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere type-code text-caption text-muted-foreground' : 'whitespace-pre-wrap wrap-anywhere type-code text-caption text-muted-foreground'}>{text}</code>;
      const head = [<RiskLabel key="r" tier={tier} hint={riskHint(request)} className="row-kind gap-1! align-bottom" />, place, agent, waits, more];
      return (
        <RowAnswer key={request.id} permission={request} can={can} alone={others === 0 && !stopped} on={!open} disarmed={disarmed} swap={swap} look={look} onWhole={whole}
          render={(answers, words) => row(
            <>
              <RowLine>
                <Joined parts={[...head, long ? null : <span key="c">{code}{left ? <span data-testid="row-more-lines"> {left}</span> : null}</span>]} />
              </RowLine>
              {long ? code : null}
              {words}
            </>, answers)} />
      );
    }
    if (kind === 'error' && !failedJob && isLimitText(session.lastError)) {
      return <LimitNeeds sessionId={sessionId} projectId={projectId} lastError={session.lastError} look={look} onLook={whole} render={(line, answer) => row(line, answer, { more: true })} />;
    }
    const line = (icon: Parameters<typeof RowKind>[0]['icon'], word: string, said: string | null, withAgent = false) => (
      <RowLine><Joined parts={[<RowKind key="k" icon={icon} word={word} />, place, withAgent ? agent : null, waits, more, said ? <span key="s" data-testid="home-ask">{said}</span> : null]} /></RowLine>
    );
    if (failedJob) {
      return row(line('failed', W.taskFailed, ask), button(W.tellAgent, () => void job.tellAgent(), 'job-tell'),
        { more: true, own: [item('job-log', JOB_FAILURE.copy.viewLog, () => void job.viewLog(), FileText), item('job-dismiss', JOB_FAILURE.copy.dismiss, job.dismiss, X)] });
    }
    if (kind === 'error') return row(line('failed', WORDS.state.failed, ask), button(W.look, whole), { more: true });
    if (kind === 'quiet') {
      return row(line('clock', W.silent(ageWords(now - entry.since)), W.silentWhat), button(W.look, whole), { more: true, own: stall.map((x) => item(`stall-${x.id}`, x.label, x.run, undefined, x.hint)) });
    }
    if (kind === 'unsent') {
      const [first, ...rest] = stall;
      return row(line('waits', WORDS.held.notSent, null), first ? button(first.label, first.run, `stall-${first.id}`) : button(W.look, whole), { more: true, own: rest.map((x) => item(`stall-${x.id}`, x.label, x.run)) });
    }
    if (kind === 'terminal') return row(line('waits', W.terminal, stated && stated !== L.askTerminal ? stated : null), button(W.look, whole), { more: true });
    if (kind === 'loading') return row(<RowLine><Joined parts={[place, agent, <span key="s" role="status" data-testid="row-loading">{ask}</span>]} /></RowLine>, null);
    if (kind === 'plan') return row(line('ask', PHONE_V2.copy.risk.plan, ask, true), button(WORDS.plan.read, whole));
    return row(line('ask', PHONE_V2.copy.risk.question, ask, true), button(W.answer, whole));
  };
  return <li data-testid="home-needs-row" data-session={sessionId} data-kind={kind} data-active={selected || undefined} data-disarmed={disarmed || undefined} className={cn('flex flex-col', arrived && 'rail-in')}>{body()}</li>;
});

/** ticket 1504: a row that is not a waiting chat: a helper that waits (its lead chat answers for it), or a usage limit the app continues by itself. */
export function ExtraRow({ x, now, selected, onPick }: { x: FeedItem; now: number; selected: boolean; onPick(sessionId: string, key: boolean): void }) {
  const chat = useIdx((s) => s.sessions[x.sessionId]);
  const place = usePlace(x.projectId);
  const look = useLook();
  const waits = x.kind === 'worker' && x.title === ATTENTION_INBOX.copy.workerNeeds;
  return (
    <li data-testid="inbox-extra" data-kind={x.kind} data-session={x.sessionId} className="flex flex-col">
      <InboxRow testId="home-extra-line" sessionId={x.sessionId} rail="needs" mark={<RowMark kind="needs" label={W.needs} />} title={chat ? rowTitle(chat) : x.title} selected={selected}
        end={<time dateTime={new Date(x.at).toISOString()}>{ageWords(now - x.at)}</time>} more onPick={(key) => onPick(x.sessionId, key)}
        answers={<Tooltip label={C.openChat}><Button size="sm" variant="secondary" className={look} data-testid="home-answer" onClick={() => onPick(x.sessionId, false)}>{waits ? W.answer : W.look}</Button></Tooltip>}>
        <RowLine><Joined parts={[<RowKind key="k" icon={waits ? 'ask' : 'clock'} word={waits ? W.helperWaits : x.title} />, place, x.body]} /></RowLine>
      </InboxRow>
    </li>
  );
}
