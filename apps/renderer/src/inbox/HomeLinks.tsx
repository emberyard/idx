import { HOME_PAGE } from '@idx/protocol/config-home';
import { useState } from 'react';
import { Button, Dialog } from '../ui';
import { TicketItem, UnsavedItem } from './InboxFolds';
import type { TicketRow, UnsavedRow } from './inboxModel';

const L = HOME_PAGE.copy.list;

/**
 * ticket 1602: Unsaved work and My tickets are two quiet one-line links under the list. Each opens its existing list (the same rows the folds held)
 * in a dialog; nothing on the page folds. A link with nothing behind it is not drawn.
 */
export function HomeLinks({ unsaved, tickets, now }: { unsaved: readonly UnsavedRow[]; tickets: readonly TicketRow[]; now: number }) {
  const [open, setOpen] = useState<'unsaved' | 'tickets' | null>(null);
  if (unsaved.length === 0 && tickets.length === 0) return null;
  return (
    <div data-testid="home-links" className="flex flex-wrap items-center gap-x-6 gap-y-1 px-2">
      {unsaved.length > 0 ? <Button look="text" variant="quiet" size="sm" data-testid="home-link-unsaved" aria-haspopup="dialog" onClick={() => setOpen('unsaved')}>{L.unsavedLink(unsaved.length)}</Button> : null}
      {tickets.length > 0 ? <Button look="text" variant="quiet" size="sm" data-testid="home-link-tickets" aria-haspopup="dialog" onClick={() => setOpen('tickets')}>{L.ticketsLink(tickets.length)}</Button> : null}
      <Dialog open={open === 'unsaved'} onOpenChange={(v) => setOpen(v ? 'unsaved' : null)} title={HOME_PAGE.copy.unsaved} description={HOME_PAGE.copy.unsavedHint}>
        <ul data-testid="home-list-unsaved" className="flex flex-col gap-px">{unsaved.slice(0, HOME_PAGE.foldRowsMax).map((u) => <UnsavedItem key={u.projectId} u={u} now={now} />)}</ul>
      </Dialog>
      <Dialog open={open === 'tickets'} onOpenChange={(v) => setOpen(v ? 'tickets' : null)} title={HOME_PAGE.copy.tickets} description={HOME_PAGE.copy.ticketsHint}>
        <ul data-testid="home-list-tickets" className="flex flex-col gap-px">{tickets.slice(0, HOME_PAGE.foldRowsMax).map((t) => <TicketItem key={t.key} t={t} now={now} />)}</ul>
      </Dialog>
    </div>
  );
}
