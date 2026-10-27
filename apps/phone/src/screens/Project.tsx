import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { go, hrefOf } from '../app';
import { chatsOf, usePhone } from '../store';
import { Header, StatusTag, ago } from '../parts/ui';

const A = PHONE_REMOTE.app;

/** A project's chats, newest activity first, with New chat on top. */
export function ProjectScreen({ id }: { id: string }) {
  const project = usePhone((s) => s.projects.find((p) => p.id === id));
  const sessions = usePhone((s) => s.sessions);
  const chats = chatsOf({ sessions }, id);
  return (
    <main className="screen">
      <Header back title={project?.name ?? GLOSSARY.projects} subtitle={project?.path}
        action={<button type="button" className="btn btn-small" data-testid="new-chat" onClick={() => go({ name: 'new-chat', projectId: id })}>{GLOSSARY.newChat}</button>} />
      {chats.length === 0 ? <p className="empty">{A.noChats}</p> : (
        <ul className="list" data-testid="chats">
          {chats.map((c) => (
            <li key={c.id}>
              <a className="row" href={hrefOf({ name: 'chat', id: c.id })}>
                <span className="row-main">
                  <span className="row-title">{c.title || GLOSSARY.newChat}</span>
                  <span className="row-sub">{AGENT_CHOICE_LABEL[c.kind as keyof typeof AGENT_CHOICE_LABEL] ?? c.kind} · {ago(c.lastEventAt)}{c.preview ? ` · ${c.preview}` : ''}</span>
                </span>
                <StatusTag status={c.status} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
