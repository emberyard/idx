import { useMemo } from 'react';
import { CHAT_LABELS, chatDidLine } from '#config';
import type { ChatLabels } from '../host/rpc';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';

/** The labels as a stable string, so a header re-renders only when a fact changed (the session object is replaced on every event). */
const keyOf = (l: ChatLabels | undefined): string => (l ? JSON.stringify(l) : '');

/**
 * ticket 702: small chips for what the host read from this chat by rules: ticket, branch, area, PR. Nothing shows until there is a fact.
 * The "did" line sits in the tooltip of the group. CLI and model are not repeated here (the composer shows both).
 */
export function LabelChips({ sessionId, className, hideTicket }: { sessionId: string; className?: string | undefined; hideTicket?: string | undefined }) {
  const key = useIdx((s) => keyOf(s.sessions[sessionId]?.labels));
  const labels = useMemo<ChatLabels | undefined>(() => (key ? (JSON.parse(key) as ChatLabels) : undefined), [key]);
  if (!labels) return null;
  const c = CHAT_LABELS.copy;
  const chips: Array<{ id: string; text: string; tip: string }> = [];
  // ticket 726: a ticket the chat is tagged with has its own clickable chip beside this group.
  if (labels.ticket && labels.ticket !== hideTicket) chips.push({ id: 'ticket', text: labels.ticket, tip: c.ticketTip(labels.ticket) });
  if (labels.branch) chips.push({ id: 'branch', text: labels.branch, tip: c.branchTip(labels.branch) });
  for (const a of labels.areas ?? []) chips.push({ id: `area:${a}`, text: a, tip: c.areaTip(a) });
  if (labels.pr !== undefined) chips.push({ id: 'pr', text: c.pr(labels.pr), tip: c.prTip(labels.pr) });
  if (chips.length === 0) return null;
  const did = chatDidLine(labels);
  return (
    <span data-testid="label-chips" role="group" aria-label={c.chipsLabel} title={[did, c.derived].filter(Boolean).join(' · ')}
      className={cn('flex min-w-0 shrink items-center gap-1 overflow-hidden', className)}>
      {chips.map((x) => (
        <span key={x.id} data-label={x.id.split(':')[0]} title={x.tip}
          className="inline-flex h-control-xs min-w-0 max-w-40 shrink items-center rounded-md bg-hover px-1.5 text-xs text-muted-foreground">
          <span className="truncate">{x.text}</span>
        </span>
      ))}
    </span>
  );
}
