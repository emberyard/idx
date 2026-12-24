import { SIMPLER, TURN } from '#config';
import { isSimpler, useSimpler } from '../store/labs';
import { Bell, Flag } from 'lucide-react';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui';
import { formatAge } from '../lib/format';
import type { TurnInfo } from '../store/turn';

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
  unknown: 'border border-border text-muted-foreground',
};

/**
 * ticket 502: the person's own come-back flag (a sidebar row and the header), and in the header Not sure: the honest answer for a CLI in a terminal
 * that reports nothing. Needs you, Working and Failed are said by the row's dot, the thread's cards and the live line, never here.
 */
export function TurnTag({ info, variant, now, className, compact = false }: { info: TurnInfo | null; variant: 'row' | 'header'; now: number; className?: string | undefined; compact?: boolean; /** ticket 942: the chat, so the header's working mark can stand still when its work is not visibly going on. */ sessionId?: string | undefined }) {
  // ticket 737 (Simpler layout): one attention vocabulary.
  const simpler = useSimpler();
  if (!info) return null;
  const shown = variant === 'header' && info.turn === 'unknown';
  if (!shown && !info.flagged) return null;
  const title = turnTitle(info, now);
  const label = (simpler ? SIMPLER.copy.turnLabel : compact ? TURN.short : TURN.label)[info.turn];
  return (
    <Tooltip label={title} className={cn(variant === 'row' ? 'min-w-0' : 'shrink-0', className)}>
      <span data-turn-tag={info.turn} data-turn-cause={info.cause} data-turn-flagged={info.flagged || undefined} aria-description={title} className="inline-flex items-center gap-1">
        {shown ? <span role="img" aria-label={label} className="inline-flex h-badge items-center whitespace-nowrap rounded-sm border border-border px-1 text-xs font-medium text-muted-foreground">{label}</span> : null}
        {info.flagged ? <FlagMark info={info} header={variant === 'header'} compact={compact} /> : null}
      </span>
    </Tooltip>
  );
}

function FlagMark({ info, header, compact }: { info: TurnInfo; header: boolean; compact: boolean }) {
  const Flagged = info.reminderDue ? Bell : Flag;
  return (
    <span role="img" aria-label={info.reminderDue ? TURN.flag.due : TURN.flag.label} data-turn-flag className={cn('inline-flex items-center gap-0.5 text-xs font-medium', info.reminderDue ? 'text-foreground' : 'text-muted-foreground')}>
      <Flagged aria-hidden className="size-icon-status" />{header && !compact ? (info.reminderDue ? TURN.flag.due : TURN.flag.tag) : null}
    </span>
  );
}
