import { CHAT_IDENTITY, SIMPLER, TURN, type AttentionReasonId } from '#config';
import { isSimpler, useSimpler } from '../store/labs';
import { ATTENTION_VISUAL } from '../ui/attentionVisual';
import { Bell, Flag } from 'lucide-react';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';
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

/** ticket 614: a finished reply is not urgent, so on a row it reads as quiet as the AI tag (the word stays; the accent is kept for approvals, questions and errors). */
const TONE_QUIET = 'bg-hover text-muted-foreground';

/** ticket 645: a row's cause word takes its colour from the one state -> visual map (amber for approval / question, red for error). */
const CAUSE_REASON: Partial<Record<TurnInfo['cause'], AttentionReasonId>> = { approval: 'approve', question: 'answer', error: 'error' };
function rowCauseTone(info: TurnInfo): string {
  if (info.cause === 'finished') return TONE_QUIET;
  const reason = CAUSE_REASON[info.cause];
  const text = reason ? ATTENTION_VISUAL.reason[reason].text : undefined;
  return cn('bg-hover', text ?? 'text-muted-foreground');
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
export function TurnTag({ info, variant, now, className, compact = false, column = false }: { info: TurnInfo | null; variant: 'row' | 'header'; now: number; className?: string | undefined; compact?: boolean; /** ticket 632: the header of a chat column that is not focused, which keeps every state (it is read at a glance from the side). */ column?: boolean }) {
  // ticket 737 (Simpler layout): one attention vocabulary: Needs you / Working, and Not sure only where the CLI cannot tell (no "Nothing pending").
  const simpler = useSimpler();
  if (!info) return null;
  const LABEL = simpler ? SIMPLER.copy.turnLabel : TURN.label;
  const SHORT = simpler ? SIMPLER.copy.turnLabel : TURN.short;
  // ticket 617: a row says Your turn only when the chat is blocked on you (approval, question, error); finished and working say nothing there
  // (the unread dot and the spinner do). ticket 632 (H1): the header of the chat you are reading says the same: a tag only for a blocker
  // (Your turn, Nothing pending and Not sure were words about a chat already in front); working is the one loader (ticket 651). An unfocused column keeps every state.
  const working = variant === 'header' && !column && info.turn === 'ai';
  const shown = variant === 'row' || !column ? isBlocker(info) : info.turn === 'you' || info.turn === 'ai' || info.turn === 'unknown' || (info.turn === 'idle' && !simpler);
  const title = turnTitle(info, now);
  if (working) {
    return (
      <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={title} className={cn('inline-flex shrink-0 items-center gap-1', className)}>
        <span role="img" aria-label={LABEL.ai} data-turn-working className="inline-flex size-icon-status items-center justify-center"><Loader /></span>
        {info.flagged ? <FlagMark info={info} header compact={compact} /> : null}
      </span>
    );
  }
  if (!shown && !info.flagged) return null;
  // ticket 599: on a row, "Your turn" says why (approval, question, error, finished).
  // ticket 645: a row shows the cause word alone ("approval"); the glyph, the rail and the colour already say it is your turn, and the full
  // "Your turn, approval" stays in the accessible name and the tooltip, so the chat title keeps its room at every sidebar width.
  const cause = variant === 'row' && info.turn === 'you' ? (simpler ? SIMPLER.copy.turnCause[info.cause] : CHAT_IDENTITY.cause[info.cause]) : undefined;
  const rowTone = variant === 'row' && info.turn === 'you' ? rowCauseTone(info) : null;
  return (
    <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} title={title} className={cn('inline-flex items-center gap-1', variant === 'row' ? 'min-w-0' : 'shrink-0', className)}>
      {shown ? (
        <span role="img" aria-label={CHAT_IDENTITY.copy.turnAria(LABEL[info.turn], cause)} data-turn-cause-word={cause} className={cn('inline-flex h-badge items-center whitespace-nowrap rounded-sm px-1 text-2xs font-medium', variant === 'row' && 'min-w-0 max-w-full', rowTone ?? TONE[info.turn])}>{variant === 'row' ? <span className="min-w-0 truncate">{cause ?? SHORT[info.turn]}</span> : compact ? SHORT[info.turn] : LABEL[info.turn]}</span>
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
