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
import { Truncate } from '../ui';
import { ATTENTION_STATE } from '#config';
import { lookOf } from '../ui/attentionVisual';
import type { TicketRow, TicketState, UnsavedRow } from './inboxModel';

const C = HOME_PAGE.copy;

/** A closed fold under Done today: the whole header is the button, the count sits after the name. */
export function Fold({ id, label, count, children }: { id: string; label: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (count === 0) return null;
  return (
    <section data-testid={`inbox-fold-${id}`} data-open={open || undefined} className="flex flex-col">
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)}
        className="flex h-control-sm items-center gap-1.5 rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} />
        <span className="font-medium">{label}</span><span className="tabular-nums">{count}</span>
      </button>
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
      <button type="button" data-testid="inbox-unsaved-row" data-project={u.projectId} onClick={() => void actions.openChat(u.projectId)} title={`${name}\n${why}`}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex size-icon shrink-0 items-center justify-center">{project ? <PlaceIcon project={project} className="size-icon-sm text-muted-foreground" /> : null}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Truncate text={name} className="text-sm text-foreground" />
          <Truncate text={`${PROJECT_CARDS.copy.states[u.card.state]} · ${why}`} className="text-xs text-muted-foreground" />
        </span>
        <span className="shrink-0 self-start pt-0.5 text-xs tabular-nums text-muted-foreground">{u.card.lastActivityAt === null ? '' : formatAge(Math.max(0, now - u.card.lastActivityAt))}</span>
      </button>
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
      <button type="button" data-testid="inbox-ticket-row" data-ticket={t.key} onClick={() => void actions.openChat(t.newest.projectId, t.newest.id)}
        title={`${t.key} · ${C.ticketChats(t.chats.length)}\n${t.chats.map(sessionLabel).join('\n')}\n${C.ticketNoJira}`}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex size-icon shrink-0 items-center justify-center"><ChatMark kind={look.glyph} label={word} /></span>
        <span className="shrink-0 font-mono text-xs text-foreground">{t.key}</span>
        <Truncate text={sessionLabel(t.newest)} className="min-w-0 flex-1 text-sm text-muted-foreground" />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{C.ticketChats(t.chats.length)}</span>
        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{formatAge(Math.max(0, now - t.at))}</span>
      </button>
    </li>
  );
}
