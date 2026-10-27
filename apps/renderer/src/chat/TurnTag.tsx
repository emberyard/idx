import { CHAT_IDENTITY, TURN } from '#config';
import { Bell, Flag } from 'lucide-react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import type { TurnInfo } from '../store/turn';
import { isBlocker } from '../store/turn';

/** ticket 502: the words a tag says on hover and to a screen reader: the lead, the CLI's own sentence, how sure the app is, the flag. */
export function turnTitle(info: TurnInfo, now: number): string {
  const when = info.remindAt === null ? null : info.remindAt <= now ? TURN.flag.due : `in ${formatAge(info.remindAt - now)}`;
  return [
    `${TURN.lead[info.turn]}.`, info.text, info.basis === 'output' ? TURN.fromOutput : '',
    info.flagged ? (when === null || when === TURN.flag.due ? TURN.flag.tip : TURN.flag.tipReminder(when)) : '',
  ].filter(Boolean).join(' ');
}

/** ticket 614: a finished reply is not urgent, so on a row it reads as quiet as the AI tag (the word stays; the accent is kept for approvals, questions and errors). */
const TONE_QUIET = 'bg-hover text-muted-foreground';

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
export function TurnTag({ info, variant, now, className, compact = false, column = false }: { info: TurnInfo | null; variant: 'row' | 'header'; now: number; className?: string | undefined; compact?: boolean; /** ticket 632: the header of a chat column that is not focused, which keeps every state (it is read at a glance from the side). */ column?: boolean }) {
  if (!info) return null;
  // ticket 617: a row says Your turn only when the chat is blocked on you (approval, question, error); finished and working say nothing there
  // (the unread dot and the spinner do). ticket 632 (H1): the header of the chat you are reading says the same: a tag only for a blocker
  // (Your turn, Nothing pending and Not sure were words about a chat already in front); working is one slow ring. An unfocused column keeps every state.
  const working = variant === 'header' && !column && info.turn === 'ai';
  const shown = variant === 'row' || !column ? isBlocker(info) : info.turn === 'you' || info.turn === 'ai' || info.turn === 'unknown' || info.turn === 'idle';
  const title = turnTitle(info, now);
  if (working) {
    return (
      <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={title} className={cn('inline-flex shrink-0 items-center gap-1', className)}>
        <span role="img" aria-label={TURN.label.ai} data-turn-working className="inline-flex size-icon-status items-center justify-center"><span className="size-2.5 animate-spin-slow rounded-full border-2 border-muted-foreground border-t-transparent" /></span>
        {info.flagged ? <FlagMark info={info} header compact={compact} /> : null}
      </span>
    );
  }
  if (!shown && !info.flagged) return null;
  // ticket 599: on a row, "Your turn" says why (approval, question, error, finished); a narrow sidebar keeps the short word.
  const cause = variant === 'row' && info.turn === 'you' ? CHAT_IDENTITY.cause[info.cause] : undefined;
  return (
    <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={title} className={cn('inline-flex items-center gap-1', variant === 'row' ? 'min-w-0' : 'shrink-0', className)}>
      {shown ? (
        <span role="img" aria-label={CHAT_IDENTITY.copy.turnAria(TURN.label[info.turn], cause)} data-turn-cause-word={cause} className={cn('inline-flex h-badge items-center whitespace-nowrap rounded-sm px-1 text-2xs font-medium', variant === 'row' && 'min-w-0 max-w-full', variant === 'row' && info.turn === 'you' && info.cause === 'finished' ? TONE_QUIET : TONE[info.turn])}>{variant === 'row' ? (<><span className="@3xs:hidden">{TURN.short[info.turn]}</span><span className="hidden min-w-0 truncate @3xs:block">{TURN.label[info.turn]}{cause ? `${CHAT_IDENTITY.causeJoin}${cause}` : ''}</span></>) : compact ? TURN.short[info.turn] : TURN.label[info.turn]}</span>
      ) : null}
      {info.flagged ? <FlagMark info={info} header={variant === 'header'} compact={compact} /> : null}
    </span>
  );
}

function FlagMark({ info, header, compact }: { info: TurnInfo; header: boolean; compact: boolean }) {
  const Flagged = info.reminderDue ? Bell : Flag;
  return (
    <span role="img" aria-label={info.reminderDue ? TURN.flag.due : TURN.flag.label} data-turn-flag className={cn('inline-flex items-center gap-0.5 text-2xs font-medium', info.reminderDue ? 'text-warning-foreground' : 'text-muted-foreground')}>
      <Flagged aria-hidden className="size-icon-status" />{header && !compact ? (info.reminderDue ? TURN.flag.due : TURN.flag.tag) : null}
    </span>
  );
}
