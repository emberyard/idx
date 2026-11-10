import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Session } from '@idx/protocol/schemas';
import { go, hrefOf } from '../app';
import { chatsOf, splitSnoozed, unreadIds, usePhone } from '../store';
import { CliMark, Header, Loader, ModeBadge, SnoozedList, when } from '../parts/ui';
import { Icon } from '../parts/icons';
import { Skeleton, useListsKnown } from './Home';

const A = PHONE_REMOTE.app;

/** IDX-922 / IDX-1180: a chat's state as the Inbox shows it: amber dot waits on you, red dot stopped, the loader runs; a new reply is an ink dot at the row's right edge (PH6). */
function stateOf(c: Session, unread: boolean): { dot: string; word: string | null; tone: string; flag: boolean } {
  if (c.status === 'needs_you') return { dot: 'dot-needs', word: A.waiting, tone: 'word-needs', flag: false };
  if (c.status === 'error') return { dot: 'dot-danger', word: A.failed, tone: 'word-danger', flag: false };
  if (c.status === 'working') return { dot: 'loader', word: PHONE_V2.copy.running, tone: '', flag: false };
  return { dot: 'dot-none', word: unread ? PHONE_WEB.copy.newReply : null, tone: 'word-new', flag: unread };
}

/** A project's chats, newest activity first, two lines each (title, then state · CLI · time · first message), with New chat on top. */
export function ProjectScreen({ id }: { id: string }) {
  const project = usePhone((s) => s.projects.find((p) => p.id === id));
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const snoozes = usePhone((s) => s.snoozes);
  const loadedAt = usePhone((s) => s.loadedAt);
  const online = usePhone((s) => s.conn === 'online');
  const known = useListsKnown();
  const { listed: chats, snoozed } = splitSnoozed(chatsOf({ sessions }, id), { snoozes, attention });
  const unread = unreadIds({ attention, sessions });
  return (
    <main className="screen screen-edge">
      <Header back title={project ? (project.quick ? GLOSSARY.chats : project.name) : GLOSSARY.projects} subtitle={project && !project.quick ? project.path : undefined}
        action={<button type="button" className="icon-btn" aria-label={GLOSSARY.newChat} data-testid="new-chat" onClick={() => go({ name: 'new-chat', projectId: id })}><Icon name="compose" /></button>} />
      <section className="section">
        {loadedAt === null && online ? <Skeleton lists /> : chats.length === 0 && snoozed.length === 0 ? (known ? <p className="empty">{A.noChats}</p> : <p className="empty">{PHONE_WEB.copy.mac.unknown}</p>) : chats.length === 0 ? null : (
          <ul className="list" data-testid="chats">
            {chats.map((c) => {
              const st = stateOf(c, unread.has(c.id));
              return (
                <li key={c.id}>
                  <a className="row row-two" href={hrefOf({ name: 'chat', id: c.id })}>
                    {st.dot === 'loader' ? <span className="row-lead" aria-hidden><Loader /></span> : <span className={`row-dot ${st.dot}`} aria-hidden />}
                    <span className="row-main">
                      <span dir="auto" className="row-title">{c.title || GLOSSARY.newChat}</span>
                      <span className="row-meta">
                        {st.word ? <span className={`word ${st.tone}`} data-testid={st.tone === 'word-new' ? 'chat-unread' : undefined}>{st.word}</span> : null}
                        <CliMark session={c} />
                        <span>{when(c.lastEventAt)}</span>
                        <ModeBadge mode={c.permissionMode} projectId={c.projectId} />
                      </span>
                      {c.preview ? <span className="row-detail">{c.preview}</span> : null}
                    </span>
                    {st.flag ? <span className="row-flag flag-unread" aria-hidden /> : null}
                    <Icon name="chevron" className="chev" />
                  </a>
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
