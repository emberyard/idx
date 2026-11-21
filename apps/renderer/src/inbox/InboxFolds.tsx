import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { unsavedWhy } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { projectLabel, sessionLabel } from '../store/selectors';
import { ChatMark } from '../sidebar/marks';
import { Button, Row } from '../ui';
import { ATTENTION_STATE } from '#config';
import { lookOf } from '../ui/attentionVisual';
import type { TicketRow, TicketState, UnsavedRow } from './inboxModel';

const C = HOME_PAGE.copy;

/** A closed fold under Done today: the whole header is the button, the count sits after the name. */
export function Fold({ id, label, count, hint, children }: { id: string; label: string; count: number; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (count === 0) return null;
  return (
    <section data-testid={`inbox-fold-${id}`} data-open={open || undefined} className="flex flex-col">
      <Button variant="quiet" size="sm" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)} className="justify-start">
        <ChevronRight aria-hidden className={cn('transition-quick', open && 'rotate-90')} />
        <span>{label}</span><span className="tabular-nums">{count}</span>
        {hint ? <span data-fold-hint className="min-w-0 truncate font-normal text-subtle-foreground">{hint}</span> : null}
      </Button>
      {open ? <ul id={panel} className="flex flex-col gap-px">{children}</ul> : null}
    </section>
  );
}

export function UnsavedItem({ u, now }: { u: UnsavedRow; now: number }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[u.projectId]);
  const why = unsavedWhy(u.card).join(' · ');
  const name = projectLabel(project);
  return (
    <li>
      <Row variant="list" size="lg" title={name} description={`${PROJECT_CARDS.copy.states[u.card.state]} · ${why}`} leading={project ? <PlaceIcon project={project} className="size-icon-sm" /> : undefined}
        meta={u.card.lastActivityAt === null ? undefined : formatAge(Math.max(0, now - u.card.lastActivityAt))}
        onClick={() => void actions.openChat(u.projectId)} controlProps={{ 'data-testid': 'inbox-unsaved-row', 'data-project': u.projectId }} />
    </li>
  );
}

const TICKET_LOOK: Readonly<Record<TicketState, Parameters<typeof lookOf>[0]>> = {
  needs_you: { state: 'needs_you', reason: 'answer' }, running: { state: 'running', reason: null }, new_reply: { state: 'new_reply', reason: null }, quiet: { state: 'quiet', reason: null },
};

export function TicketItem({ t, now }: { t: TicketRow; now: number }) {
  const actions = useActions();
  const look = lookOf(TICKET_LOOK[t.state]);
  const word = ATTENTION_STATE.states[TICKET_LOOK[t.state].state].word || t.key;
  return (
    <li>
      <Row variant="list" size="md" title={`${t.key} · ${sessionLabel(t.newest)}`} leading={<ChatMark kind={look.glyph} label={word} />}
        meta={`${C.ticketChats(t.chats.length)} · ${formatAge(Math.max(0, now - t.at))}`}
        onClick={() => void actions.openChat(t.newest.projectId, t.newest.id)}
        controlProps={{ 'data-testid': 'inbox-ticket-row', 'data-ticket': t.key, 'aria-description': `${t.chats.map(sessionLabel).join('; ')}. ${C.ticketNoJira}` }} />
    </li>
  );
}
