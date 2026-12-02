import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { formatAge } from '../lib/format';
import { unsavedWhy } from '../projects/cards';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx } from '../store/context';
import { projectLabel, sessionLabel } from '../store/selectors';
import { ChatMark } from '../sidebar/marks';
import { Row } from '../ui';
import { ATTENTION_STATE } from '#config';
import { lookOf } from '../ui/attentionVisual';
import type { TicketRow, TicketState, UnsavedRow } from './inboxModel';

const C = HOME_PAGE.copy;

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
