import { ATTENTION_STATE, SIMPLER, TURN } from '#config';
import { isSimpler, useSimpler } from '../store/labs';
import { Bell, Flag } from 'lucide-react';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';
import { useIdxOr } from '../store/context';
import { quietTitle, useQuietMark } from './quietMotion';
import { formatAge } from '../lib/format';
import type { TurnInfo } from '../store/turn';
import { isBlocker } from '../store/turn';

/** ticket 502: the words a tag says on hover and to a screen reader: the lead, the CLI's own sentence, how sure the app is, the flag. */
export function turnTitle(info: TurnInfo, now: number): string {
  const when = info.remindAt === null ? null : info.remindAt <= now ? TURN.flag.due : `in ${formatAge(info.remindAt - now)}`;
  const lead = isSimpler() ? SIMPLER.copy.turnLead : TURN.lead;
  return [
    `${lead[info.turn]}.`, info.text, info.basis === 'output' ? TURN.fromOutput : '',
    info.flagged ? (when === null || when === TURN.flag.due ? TURN.flag.tip : TURN.flag.tipReminder(when)) : '',
  ].filter(Boolean).join(' ');
}

const TONE: Record<TurnInfo['turn'], string> = {
  you: 'bg-primary/12 text-primary',
  ai: 'bg-hover text-muted-foreground',
  idle: 'bg-hover text-muted-foreground',
  unknown: 'border border-dashed border-border text-muted-foreground',
};

/**
 * ticket 502: whose turn it is, as a small tag. `row` (a sidebar row) says only what is worth a glance: Your turn, AI working and the flag;
 * `header` also says Not sure (the honest answer for a CLI in a terminal that reports nothing) and Nothing pending. The sentence behind it
 * is the tooltip. Colour is never the only channel: the words are there.
 */
export function TurnTag({ info, variant, now, className, compact = false, column = false, sessionId }: { info: TurnInfo | null; variant: 'row' | 'header'; now: number; className?: string | undefined; compact?: boolean; /** ticket 632: the header of a chat column that is not focused, which keeps every state (it is read at a glance from the side). */ column?: boolean; /** ticket 942: the chat, so the header's working mark can stand still when its work is not visibly going on. */ sessionId?: string | undefined }) {
  // ticket 737 (Simpler layout): one attention vocabulary: Needs you / Working, and Not sure only where the CLI cannot tell (no "Nothing pending").
  const simpler = useSimpler();
  const quiet = useQuietMark(sessionId, variant === 'header' && info?.turn === 'ai');
  const liveKnown = useIdxOr((s) => s.liveKnown, false);
  const procLive = useIdxOr((s) => (sessionId ? s.live[sessionId] === true : true), true);
  if (!info) return null;
  const LABEL = simpler ? SIMPLER.copy.turnLabel : TURN.label;
  const SHORT = simpler ? SIMPLER.copy.turnLabel : TURN.short;
  // ticket 617: a row says Your turn only when the chat is blocked on you (approval, question, error); finished and working say nothing there
  // (the unread dot and the spinner do). ticket 632 (H1): the header of the chat you are reading says the same: a tag only for a blocker
  // (Your turn, Nothing pending and Not sure were words about a chat already in front); working is the one loader (ticket 651). An unfocused column keeps every state.
  const working = variant === 'header' && !column && info.turn === 'ai';
  // ticket 755: a row carries one mark for a blocked chat, its dot; what it needs is said once, in the Needs you list. The row tag is only the
  // person's own come-back flag.
  // ticket 925: a chat that stopped with an error says Error in its header even after the error left the Needs you list (seen or dismissed):
  // its sidebar row still shows the error mark, so a blank header was the one surface saying nothing. Calm tone; Needs you stays for blockers.
  // While the error is still in Needs you, the card says it. After it leaves that list, the header is the one place left.
  const ended = variant === 'header' && info.cause === 'error' && !isBlocker(info);
  // An approval, a question, or a live error is a card in the thread. The header does not say it again.
  const inThread = info.cause === 'approval' || info.cause === 'question' || (info.cause === 'error' && isBlocker(info));
  const shown = variant === 'row' ? false : ended || (!column ? isBlocker(info) && !inThread : info.turn === 'you' || info.turn === 'ai' || info.turn === 'unknown' || (info.turn === 'idle' && !simpler));
  const title = turnTitle(info, now);
  if (working) {
    return (
      <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={quiet ? `${quietTitle(liveKnown, procLive)}. ${title}` : title} className={cn('inline-flex shrink-0 items-center gap-1', className)}>
        <span role="img" aria-label={LABEL.ai} data-turn-working data-quiet={quiet || undefined} className="inline-flex size-icon-status items-center justify-center"><Loader quiet={quiet} /></span>
        {info.flagged ? <FlagMark info={info} header compact={compact} /> : null}
      </span>
    );
  }
  if (!shown && !info.flagged) return null;
  // ticket 755: an error is not a request: the header says Error (the word of the Needs you list), not Needs you.
  const label = info.cause === 'error' ? ATTENTION_STATE.reasons.error.word : compact ? SHORT[info.turn] : LABEL[info.turn];
  return (
    <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={title} className={cn('inline-flex items-center gap-1', variant === 'row' ? 'min-w-0' : 'shrink-0', className)}>
      {shown ? (
        <span role="img" aria-label={label} className={cn('inline-flex h-badge items-center whitespace-nowrap rounded-sm px-1 text-xs font-medium', info.cause === 'error' ? 'bg-hover text-attn-error-foreground' : TONE[info.turn])}>{label}</span>
      ) : null}
      {info.flagged ? <FlagMark info={info} header={variant === 'header'} compact={compact} /> : null}
    </span>
  );
}

function FlagMark({ info, header, compact }: { info: TurnInfo; header: boolean; compact: boolean }) {
  const Flagged = info.reminderDue ? Bell : Flag;
  return (
    <span role="img" aria-label={info.reminderDue ? TURN.flag.due : TURN.flag.label} data-turn-flag className={cn('inline-flex items-center gap-0.5 text-xs font-medium', info.reminderDue ? 'text-warning-foreground' : 'text-muted-foreground')}>
      <Flagged aria-hidden className="size-icon-status" />{header && !compact ? (info.reminderDue ? TURN.flag.due : TURN.flag.tag) : null}
    </span>
  );
}
