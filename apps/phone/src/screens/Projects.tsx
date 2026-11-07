import { useEffect, useMemo } from 'react';
import { projectRows, type ProjectRow } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { go, hrefOf } from '../app';
import { chatsOf, unreadIds, usePhone } from '../store';
import { MacCard } from '../parts/MacCard';
import { Icon } from '../parts/icons';
import { when } from '../parts/ui';
import { Skeleton, useListsKnown, useWide } from './Home';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy;

/** "3 chats · 1 needs you · 2 running": counts in words, the waiting one in amber. Nothing about a state that is zero. */
function Facts({ row, fresh }: { row: ProjectRow; fresh: number }) {
  const F = W.projectFacts;
  return (
    <span className="row-meta row-meta-wrap">
      {row.needs > 0 ? <span className="word word-needs">{F.needs(row.needs)}</span> : null}
      {row.running > 0 ? <span>{F.running(row.running)}</span> : null}
      {fresh > 0 ? <span className="word word-new" data-testid="project-unread">{A.unreadCount(fresh)}</span> : null}
      {row.chats > 0 ? <span>{F.chats(row.chats)}</span> : null}
      {row.chats > 0 ? <span>{when(row.lastAt)}</span> : null}
    </span>
  );
}

/**
 * IDX-922: the Projects tab (the iPhone app's tab, same shared order: pinned first, then by last activity). Each row says what needs you
 * and what runs in words; chats with no project are one row. New project is a full-size button, never a 36 px pill.
 */
export function ProjectsScreen() {
  const projects = usePhone((s) => s.projects);
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const loadedAt = usePhone((s) => s.loadedAt);
  const state = usePhone((s) => s.conn);
  const known = useListsKnown();
  const rows = useMemo(() => projectRows({ projects, sessions, attention }), [projects, sessions, attention]);
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  const quick = projects.filter((p) => p.quick && !p.archived).map((p) => ({ p, chats: chatsOf({ sessions }, p.id) })).filter((x) => x.chats.length > 0);
  const all = [...rows.pinned, ...rows.rest];
  const freshOf = (id: string) => chatsOf({ sessions }, id).filter((c) => unread.has(c.id)).length;
  const noProjects = loadedAt !== null && known && all.length === 0 && quick.length === 0;
  const wide = useWide();
  const desk = wide && all.length > 0;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-desk', desk);
    return () => document.documentElement.removeAttribute('data-desk');
  }, [desk]);

  return (
    <main className={`screen screen-root${desk ? ' is-desk' : ''}`}>
      <div className="desk-col">
      <header className="large-bar">
        <h1>{W.tabs.projects}</h1>
        {noProjects ? null : <button type="button" className="icon-btn icon-btn-ink" aria-label={A.newProject} data-testid="new-project" onClick={() => go({ name: 'new-project' })}><Icon name="plus" /></button>}
      </header>
      {state === 'online' ? null : <MacCard />}
      {loadedAt === null ? (state === 'connecting' || state === 'online' ? <Skeleton lists /> : <p className="empty empty-pad">{W.mac.unknown}</p>) : (
        <section className="section">
          {all.length === 0 && quick.length === 0 ? (known ? (
            <div className="empty-hero" data-testid="no-projects">
              <p>{W.projectsEmpty}</p>
              <a className="btn btn-primary" href={hrefOf({ name: 'new-project' })}>{A.newProject}</a>
            </div>
          ) : null) : (
            <ul className="list" data-testid="projects">
              {all.map((r) => (
                <li key={r.project.id}>
                  <a className="row row-two" href={hrefOf({ name: 'project', id: r.project.id })} data-unread={freshOf(r.project.id) > 0 || undefined}>
                    <span className="row-main">
                      <span dir="auto" className="row-title">{r.project.name}</span>
                      <Facts row={r} fresh={freshOf(r.project.id)} />
                    </span>
                    <Icon name="chevron" className="chev" />
                  </a>
                </li>
              ))}
              {quick.map(({ p, chats }) => (
                <li key={p.id}>
                  <a className="row row-two" href={hrefOf({ name: 'project', id: p.id })} data-testid="quick-chats">
                    <span className="row-main">
                      <span dir="auto" className="row-title">{GLOSSARY.chats}</span>
                      <span className="row-meta"><span>{W.projectFacts.chats(chats.length)}</span><span>{when(chats[0]!.lastEventAt)}</span></span>
                    </span>
                    <Icon name="chevron" className="chev" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      </div>
      {desk ? (
        <aside className="desk-stage" data-testid="desk-stage">
          {all[0] ? (
            <div className="desk-read">
              <h2 dir="auto">{all[0].project.name}</h2>
              <p className="desk-kicker">{W.projectFacts.chats(chatsOf({ sessions }, all[0].project.id).length)}</p>
              <ul className="desk-chats">
                {chatsOf({ sessions }, all[0].project.id).slice(0, 8).map((c) => (
                  <li key={c.id}><a href={hrefOf({ name: 'chat', id: c.id })}><span>{c.title || GLOSSARY.newChat}</span><span className="row-meta">{when(c.lastEventAt)}</span>{c.preview ? <span className="rail-line">{c.preview}</span> : null}</a></li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      ) : null}
    </main>
  );
}
