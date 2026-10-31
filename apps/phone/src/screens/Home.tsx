import { useEffect, useMemo } from 'react';
import { GLOSSARY, PHONE_REMOTE, PRODUCT_NAME } from '@idx/protocol/config';
import { go, hrefOf, loadCatchUp, useConn } from '../app';
import { catchUpRows, chatsOf, clearCatchUp, needsYou, splitSnoozed, unreadIds, usePhone } from '../store';
import { filesLine } from '../parts/ResultCard';
import { useV2, usageGlanceLine, usageRows } from '../v2';
import { ChatTag, CliMark, Header, ModeBadge, Section, SnoozedList, ago } from '../parts/ui';

const A = PHONE_REMOTE.app;

/** Needs you first, then Projects (pinned first, then most recently opened), then chats with no project. */
export function Home() {
  const projects = usePhone((s) => s.projects);
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const rows = useMemo(() => needsYou({ attention, sessions, projects }), [attention, sessions, projects]);
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  const v2On = useV2((s) => s.on);
  const usage = useV2((s) => s.usage);
  const glance = useMemo(() => (usage ? usageGlanceLine(usageRows(usePhone.getState().profiles, usage, Date.now())) : null), [usage]);
  const real = projects.filter((p) => !p.archived && !p.quick);
  const snoozes = usePhone((s) => s.snoozes);
  const catchUp = usePhone((s) => s.catchUp ?? []);
  // IDX-674 P0: read the catch-up list again whenever Home shows and whenever a chat finishes, waits or clears (Home stays mounted otherwise).
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const turnKey = attention.map((a) => `${a.sessionId}:${a.kind}`).join(',');
  useEffect(() => { if (online) void loadCatchUp(conn); }, [conn, online, turnKey]);
  const missed = useMemo(() => catchUpRows({ catchUp, attention, sessions, projects }), [catchUp, attention, sessions, projects]);
  const { listed: loose, snoozed: looseSnoozed } = useMemo(() => splitSnoozed(projects.filter((p) => !p.archived && p.quick).flatMap((p) => chatsOf({ sessions }, p.id)).sort((a, b) => b.lastEventAt - a.lastEventAt), { snoozes, attention }), [projects, sessions, snoozes, attention]);

  return (
    <main className="screen">
      <Header title={PRODUCT_NAME} action={<a className="btn btn-small" href={hrefOf({ name: 'alerts' })} data-testid="open-alerts">{A.alerts}</a>} />
      {v2On ? (
        <nav className="v2-links" aria-label={PHONE_REMOTE.v2.settings.title}>
          <a className="btn btn-small btn-secondary" href={hrefOf({ name: 'new-chat', projectId: '' })} data-testid="v2-new-chat">{PHONE_REMOTE.v2.newChat.title}</a>
          <a className="btn btn-small btn-secondary" href={hrefOf({ name: 'usage' })} data-testid="v2-usage">{glance ?? PHONE_REMOTE.v2.usage.open}</a>
          <a className="btn btn-small btn-secondary" href={hrefOf({ name: 'settings' })} data-testid="v2-settings">{PHONE_REMOTE.v2.settings.open}</a>
        </nav>
      ) : null}
      <Section title={A.needsYou} count={rows.length}>
        {rows.length === 0 ? <p className="empty">{A.nothingNeedsYou}</p> : (
          <ul className="list" data-testid="needs-you">
            {rows.map((r) => (
              <li key={r.session.id}>
                <a className="row row-urgent" href={hrefOf({ name: 'chat', id: r.session.id })}>
                  <span className="row-main">
                    <span className="row-title">{r.session.title || GLOSSARY.newChat}</span>
                    <span className="row-sub">{r.item.summary ?? (r.project?.name ?? '')}</span>
                  </span>
                  <span className={`tag tag-${r.item.kind === 'error' ? 'error' : 'needs_you'}`}>{r.item.kind === 'error' ? A.failed : A.waiting}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {missed.length > 0 ? (
        <Section title={A.catchUp} action={<button type="button" className="btn btn-small btn-quiet" data-testid="catch-up-clear" onClick={() => clearCatchUp()}>{A.catchUpClear}</button>}>
          <ul className="list" data-testid="catch-up">
            {missed.map(({ result: r, session, project }) => (
              <li key={r.sessionId}>
                <a className="row row-result" href={hrefOf({ name: 'chat', id: r.sessionId })} data-testid="catch-up-row">
                  <span className="row-main">
                    <span className="row-title">{session.title || GLOSSARY.newChat}</span>
                    <span className="row-summary">{r.outcome === 'failed' ? A.catchUpFailed : r.spokenSummary ?? A.noSummary}</span>
                    <span className="row-sub">{[project && !project.quick ? project.name : null, filesLine(r), ago(r.finishedAt)].filter(Boolean).join(' · ')}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={GLOSSARY.projects} action={<button type="button" className="btn btn-small" onClick={() => go({ name: 'new-project' })}>{A.newProject}</button>}>
        {real.length === 0 ? <p className="empty">{A.noProjects}</p> : (
          <ul className="list" data-testid="projects">
            {real.map((p) => {
              const chats = chatsOf({ sessions }, p.id);
              const working = chats.filter((c) => c.status === 'working').length;
              const fresh = chats.filter((c) => unread.has(c.id)).length;
              return (
                <li key={p.id}>
                  <a className="row" href={hrefOf({ name: 'project', id: p.id })} data-unread={fresh > 0 || undefined}>
                    <span className="row-main">
                      <span className="row-title">{p.name}</span>
                      <span className="row-sub">{A.chatCount(chats.length)}{chats[0] ? ` · ${ago(chats[0].lastEventAt)}` : ''}</span>
                    </span>
                    {fresh > 0 ? <span className="tag tag-new" data-testid="project-unread">{A.unreadCount(fresh)}</span> : null}
                    {working > 0 ? <span className="tag tag-working">{A.working}</span> : null}
                    <span className="chev" aria-hidden>›</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {loose.length > 0 || looseSnoozed.length > 0 ? (
        <Section title={GLOSSARY.chats}>
          <ul className="list">
            {loose.slice(0, 20).map((c) => (
              <li key={c.id}>
                <a className="row" href={hrefOf({ name: 'chat', id: c.id })}>
                  <span className="row-main">
                    <span className="row-title">{c.title || GLOSSARY.newChat}</span>
                    <span className="row-sub"><CliMark session={c} /> · {ago(c.lastEventAt)}</span>
                  </span>
                  <ModeBadge mode={c.permissionMode} projectId={c.projectId} />
                  <ChatTag status={c.status} unread={unread.has(c.id)} />
                </a>
              </li>
            ))}
          </ul>
          <SnoozedList items={looseSnoozed} hrefOf={(cid) => hrefOf({ name: 'chat', id: cid })} />
        </Section>
      ) : null}
    </main>
  );
}
