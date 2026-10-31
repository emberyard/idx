import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { go, hrefOf } from '../app';
import { chatsOf, splitSnoozed, unreadIds, usePhone } from '../store';
import { ChatTag, Header, ModeBadge, SnoozedList, ago } from '../parts/ui';

const A = PHONE_REMOTE.app;

/** A project's chats, newest activity first, with New chat on top. */
export function ProjectScreen({ id }: { id: string }) {
  const project = usePhone((s) => s.projects.find((p) => p.id === id));
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const snoozes = usePhone((s) => s.snoozes);
  const { listed: chats, snoozed } = splitSnoozed(chatsOf({ sessions }, id), { snoozes, attention });
  const unread = unreadIds({ attention, sessions });
  return (
    <main className="screen">
      <Header back title={project?.name ?? GLOSSARY.projects} subtitle={project?.path}
        action={<button type="button" className="btn btn-small" data-testid="new-chat" onClick={() => go({ name: 'new-chat', projectId: id })}>{GLOSSARY.newChat}</button>} />
      {chats.length === 0 && snoozed.length === 0 ? <p className="empty">{A.noChats}</p> : chats.length === 0 ? null : (
        <ul className="list" data-testid="chats">
          {chats.map((c) => (
            <li key={c.id}>
              <a className="row" href={hrefOf({ name: 'chat', id: c.id })}>
                <span className="row-main">
                  <span className="row-title">{c.title || GLOSSARY.newChat}</span>
                  <span className="row-sub">{AGENT_CHOICE_LABEL[c.kind as keyof typeof AGENT_CHOICE_LABEL] ?? c.kind} · {ago(c.lastEventAt)}{c.preview ? ` · ${c.preview}` : ''}</span>
                </span>
                <ModeBadge mode={c.permissionMode} projectId={c.projectId} />
                <ChatTag status={c.status} unread={unread.has(c.id)} />
              </a>
            </li>
          ))}
        </ul>
      )}
      <SnoozedList items={snoozed} hrefOf={(cid) => hrefOf({ name: 'chat', id: cid })} />
    </main>
  );
}
