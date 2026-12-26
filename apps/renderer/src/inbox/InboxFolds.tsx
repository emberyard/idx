import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { formatAge } from '../lib/format';
import { unsavedWhy } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { projectLabel, sessionLabel } from '../store/selectors';
import { ChatMark } from '../sidebar/marks';
import { Button, Dialog, FoldChevron, Row, TextLink } from '../ui';
import { ATTENTION_STATE, WORDS } from '#config';
import { type ReactNode, useState } from 'react';
import { lookOf } from '../ui/attentionVisual';
import type { TicketRow, TicketState, UnsavedRow } from './inboxModel';

const C = HOME_PAGE.copy;

function UnsavedItem({ u, now }: { u: UnsavedRow; now: number }) {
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

function TicketItem({ t, now }: { t: TicketRow; now: number }) {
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

const W = WORDS.inbox;

export interface FoldFacts {
  /** The day's results already looked at; the page lists them itself. */
  reviewed: number; reviewedOpen: boolean; onReviewed(): void;
  unsaved: readonly UnsavedRow[]; tickets: readonly TicketRow[]; now: number;
}

/** The two lists behind a word (ticket 1602): uncommitted work and tickets each open in a dialog. */
function useLists({ unsaved, tickets, now }: Pick<FoldFacts, 'unsaved' | 'tickets' | 'now'>): { show(v: 'unsaved' | 'tickets'): void; dialogs: ReactNode } {
  const [open, setOpen] = useState<'unsaved' | 'tickets' | null>(null);
  return {
    show: setOpen,
    dialogs: (
      <>
        <Dialog open={open === 'unsaved'} onOpenChange={(v) => setOpen(v ? 'unsaved' : null)} title={W.uncommitted} description={C.unsavedHint}>
          <ul data-testid="home-list-unsaved" className="flex flex-col gap-px">{unsaved.slice(0, HOME_PAGE.foldRowsMax).map((u) => <UnsavedItem key={u.projectId} u={u} now={now} />)}</ul>
        </Dialog>
        <Dialog open={open === 'tickets'} onOpenChange={(v) => setOpen(v ? 'tickets' : null)} title={W.tickets} description={C.ticketsHint}>
          <ul data-testid="home-list-tickets" className="flex flex-col gap-px">{tickets.slice(0, HOME_PAGE.foldRowsMax).map((t) => <TicketItem key={t.key} t={t} now={now} />)}</ul>
        </Dialog>
      </>
    ),
  };
}

/** The last line of the list: what is there but asks for nothing. A word with nothing behind it is left out. */
export function InboxFolds(f: FoldFacts) {
  const lists = useLists(f);
  if ((f.reviewed === 0 || f.reviewedOpen) && f.unsaved.length === 0 && f.tickets.length === 0) return null;
  const word = (id: string, text: string, n: number, run: () => void, fold = false) => (
    <Button size="sm" variant="quiet" className="gap-1.5 text-meta" data-testid={`home-link-${id}`} {...(fold ? { 'aria-expanded': false } : { 'aria-haspopup': 'dialog' as const })} onClick={run}>{fold ? <FoldChevron open={false} size="sm" /> : null}{text} · {n}</Button>
  );
  return (
    <div data-testid="home-links" className="-ml-0.5 flex flex-wrap gap-x-1">
      {f.reviewed > 0 && !f.reviewedOpen ? word('reviewed', W.reviewedToday, f.reviewed, f.onReviewed, true) : null}
      {f.unsaved.length > 0 ? word('unsaved', W.uncommitted, f.unsaved.length, () => lists.show('unsaved')) : null}
      {f.tickets.length > 0 ? word('tickets', W.tickets, f.tickets.length, () => lists.show('tickets')) : null}
      {lists.dialogs}
    </div>
  );
}

/** Nothing waits and nothing is to review: one plain sentence, then a quiet line for each thing that is there all the same. */
export function InboxCalm({ working, workingRows, reviewedRows, ...f }: FoldFacts & { working: number; workingRows: ReactNode; reviewedRows: ReactNode }) {
  const lists = useLists(f);
  const [workingOpen, setWorkingOpen] = useState(false);
  const line = (id: string, text: string, n: number, run: () => void, open?: boolean) => (n === 0 ? null : (
    <TextLink data-testid={`home-link-${id}`} {...(open === undefined ? { 'aria-haspopup': 'dialog' as const } : { 'aria-expanded': open })} onClick={run}
      className="my-0 flex h-control w-full items-center gap-2 rounded-none border-b border-separator no-underline">
      <FoldChevron open={open === true} size="sm" /><span className="min-w-0 flex-1 type-ui">{text}</span><span className="type-meta tabular-nums text-subtle-foreground">{n}</span>
    </TextLink>
  ));
  return (
    <div data-testid="inbox-calm" className="mx-auto mt-32 flex w-full max-w-130 flex-col gap-2 px-(--idx-size-text-edge)">
      <h2 className="mb-4 section-title text-foreground!">{W.nothing}</h2>
      {line('working', W.working, working, () => setWorkingOpen((v) => !v), workingOpen)}
      {workingOpen ? workingRows : null}
      {line('reviewed', W.reviewedToday, f.reviewed, f.onReviewed, f.reviewedOpen)}
      {f.reviewedOpen ? reviewedRows : null}
      {line('unsaved', W.uncommitted, f.unsaved.length, () => lists.show('unsaved'))}
      {line('tickets', W.tickets, f.tickets.length, () => lists.show('tickets'))}
      {lists.dialogs}
    </div>
  );
}
