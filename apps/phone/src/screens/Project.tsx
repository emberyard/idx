import { needsYou, needsYouCount } from '@idx/phone-core';
import { WIDGETS } from '@idx/tokens';
import { CLI_MARK, GLOSSARY, LIMIT_CARD, PHONE_REMOTE, stopIsRetryable } from '@idx/protocol/config';
import { limitClockText } from '@idx/protocol/limit-view';
import { STATUS_RULE } from '@idx/tokens';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { LimitResume, Session } from '@idx/protocol/schemas';
import { go, hrefOf } from '../app';
import { chatsOf, splitSnoozed, unreadIds, usePhone } from '../store';
import { CliMark, Header, ModelMark, ModeBadge, SnoozedList, when } from '../parts/ui';
import { Icon } from '../parts/icons';
import { Skeleton, useListsKnown } from './Home';
import { MacRowParts, MacRowTag } from '../parts/MacOnly';
import { EmptyState, IconButton, RowDetail, RowFlag, RowLead, RowLink, RowMain, RowMeta, RowTitle } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

const A = PHONE_REMOTE.app;

/** IDX-1185 PH-53 / PH-64: one 12 px glyph. The waiting row is the only row that also says the word. */
function stateOf(c: Session, unread: boolean): { glyph: 'waiting' | 'failed' | 'working' | 'stopped' | null; word: string | null; flag: boolean } {
  if (c.status === 'needs_you') return { glyph: 'waiting', word: PHONE_WORDS.state.needs_you, flag: false };
  if (c.status === 'error') return c.lastError && stopIsRetryable(c.lastError)
    ? { glyph: 'stopped', word: STATUS_RULE.stopped.label, flag: false }
    : { glyph: 'failed', word: STATUS_RULE.failed.label, flag: false };
  if (c.status === 'working') return { glyph: 'working', word: null, flag: false };
  return { glyph: null, word: null, flag: unread };
}

function StatusGlyph({ kind }: { kind: 'waiting' | 'failed' | 'working' | 'stopped' }) {
  const spec = WIDGETS.statusGlyph[kind];
  const name = spec.lucide === 'triangle' ? 'triangle' : spec.lucide === 'x' ? 'x' : 'circle';
  return (
    <span data-testid="status-glyph" data-glyph={spec.shape} data-tone={spec.tone} style={{ width: spec.sizePt, height: spec.sizePt, display: 'inline-flex' }}>
      <Icon name={name} />
    </span>
  );
}

/** ticket 897: "Waiting for Claude limit · resumes 18:00" when the Mac continues this chat at its limit reset. */
function waitLine(c: Session, waits: readonly LimitResume[] | undefined): string | null {
  const w = waits?.find((x) => x.sessionId === c.id && x.state === 'waiting');
  if (!w) return null;
  // IDX-1529: the desktop's one clock form for a limit time ("Today 18:00", "Fri 03:30"), not the browser's locale clock.
  return LIMIT_CARD.copy.waiting(CLI_MARK.names[w.kind as keyof typeof CLI_MARK.names] ?? w.kind, limitClockText(w.at, Date.now()));
}

/** A project's chats, newest activity first, two lines each (title, then state · CLI · time · first message), with New chat on top. */
export function ProjectScreen({ id }: { id: string }) {
  const project = usePhone((s) => s.projects.find((p) => p.id === id));
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const snoozes = usePhone((s) => s.snoozes);
  const waits = usePhone((s) => s.limitWaits);
  const loadedAt = usePhone((s) => s.loadedAt);
  const online = usePhone((s) => s.conn === 'online');
  const known = useListsKnown();
  const { listed: chats, snoozed } = splitSnoozed(chatsOf({ sessions }, id), { snoozes, attention });
  const unread = unreadIds({ attention, sessions });
  // IDX-1529: the one Needs you definition (attention items), as on Home and the Projects list; never a bare status.
  const projects = usePhone((s) => s.projects);
  const waiting = new Set(needsYou({ attention, sessions, projects }).map((r) => r.session.id));
  const needs = chats.filter((c) => waiting.has(c.id)).length;
  const subtitle = project && !project.quick ? [needs > 0 ? needsYouCount(needs) : null, PHONE_WEB.copy.projectFacts.chats(chats.length)].filter(Boolean).join(' · ') : undefined;
  return (
    <main className="screen screen-edge">
      <Header back title={project ? (project.quick ? GLOSSARY.chats : project.name) : GLOSSARY.projects} subtitle={subtitle}
        action={<IconButton aria-label={GLOSSARY.newChat} title={GLOSSARY.newChat} data-testid="new-chat" onClick={() => go({ name: 'new-chat', projectId: id })}><Icon name="plus" /></IconButton>} />
      <section className="section">
        {loadedAt === null && online ? <Skeleton lists /> : chats.length === 0 && snoozed.length === 0 ? (known ? <EmptyState>{A.noChats}</EmptyState> : <EmptyState>{PHONE_WEB.copy.mac.unknown}</EmptyState>) : chats.length === 0 ? null : (
          <ul className="list" data-testid="chats">
            {chats.map((c) => {
              const st = stateOf(c, unread.has(c.id));
              return (
                <li key={c.id}>
                  <RowLink size="lg" href={hrefOf({ name: 'chat', id: c.id })}>
                    {st.glyph ? <RowLead aria-hidden><StatusGlyph kind={st.glyph} /></RowLead> : null}
                    <RowMain>
                      <RowTitle dir="auto">{c.title || GLOSSARY.newChat}</RowTitle>
                      <RowMeta wrap>
                        <MacRowTag session={c} />
                        {st.word ? <span className="word" data-testid="chat-needs">{st.word}</span> : null}
                        {st.flag ? <span className="word word-new" data-testid="chat-unread">{PHONE_WORDS.state.new_reply}</span> : null}
                        <CliMark session={c} /><ModelMark session={c} />
                        <span>{when(c.lastEventAt)}</span>
                        <ModeBadge mode={c.permissionMode} projectId={c.projectId} />
                      </RowMeta>
                      <MacRowParts session={c} />
                      {waitLine(c, waits) ? <RowDetail data-testid="chat-limit-wait">{waitLine(c, waits)}</RowDetail> : c.preview ? <RowDetail>{c.preview}</RowDetail> : null}
                    </RowMain>
                    {st.flag ? <RowFlag kind="unread" /> : null}
                    <Icon name="chevron" className="chev" />
                  </RowLink>
                </li>
              );
            })}
          </ul>
        )}
        <SnoozedList items={snoozed} hrefOf={(cid) => hrefOf({ name: 'chat', id: cid })} />
      </section>
    </main>
  );
}
