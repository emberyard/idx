import { useContext, useEffect, useMemo, useState } from 'react';
import { inboxV2Of, searchLocal } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { DeskOpenContext, hrefOf, loadCatchUp, loadHome, loadWaiting, useConn, useRoute, useWide } from '../app';
import { usePhone } from '../store';
import { filesLine } from '../parts/ResultCard';
import { MacCard, clock } from '../parts/MacCard';
import { NeedsCard } from '../parts/NeedsCard';
import { Icon } from '../parts/icons';
import { useV2 } from '../v2';
import { CliMark, Section, SnoozedList, ago, when } from '../parts/ui';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy;

/**
 * IDX-922: the lists on screen are the Mac's answer from this visit (so an empty list really is empty). While connecting, offline or
 * unpaired, or while showing lists kept from an earlier visit, an empty list means "not known yet" and is never printed as "nothing".
 */
export function useListsKnown(): boolean {
  return usePhone((s) => s.conn === 'online' && s.loadedAt !== null && !s.fromCache);
}

/** Grey placeholder rows while the first lists load (never an empty state). */
export function Skeleton({ rows = PHONE_WEB.skeletonRows, label = W.loading, lists = false }: { rows?: number; label?: string; /** IDX-942: the first lists: a failed load ends the skeleton. */ lists?: boolean }) {
  const failed = usePhone((s) => (lists ? s.loadFailed : null));
  const conn = useConn();
  if (failed !== null) {
    return (
      <p className="empty empty-pad" role="alert" data-testid="lists-failed" title={failed}>
        {W.mac.listsFailed}{' '}
        <button type="button" className="btn btn-small btn-quiet" data-testid="lists-retry" onClick={() => { void loadHome(conn).catch((e: unknown) => usePhone.setState({ loadFailed: e instanceof Error ? e.message : String(e) })); }}>{W.mac.retry}</button>
      </p>
    );
  }
  return (
    <div className="skeleton" role="status" aria-label={label} data-testid="skeleton">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton-row"><i /><i /></div>)}
    </div>
  );
}

/** The chats waiting on a request (permission or question), as one stable key for the effect that reads their requests. */
const inbox0Ids = (attention: ReadonlyArray<{ sessionId: string; kind: string }>): string =>
  [...new Set(attention.filter((a) => a.kind === 'permission' || a.kind === 'question').map((a) => a.sessionId))].sort().join(',');

/** IDX-922: chats and projects on this phone whose name matches (the shared phone-core search, the iPhone Search tab's local half). */
function SearchResults({ query, now }: { query: string; now: number }) {
  const openId = useContext(DeskOpenContext);
  const projects = usePhone((s) => s.projects);
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const hit = useMemo(() => {
    const local = searchLocal(query, { projects, sessions, attention }, {}, now);
    // Also the chat's first message (the Mac sends it as `preview`), so an old chat is found by what you asked, not only its title.
    const seen = new Set(local.chats.map((c) => c.id));
    const q = query.trim().toLowerCase();
    const more = Object.values(sessions).filter((c) => !seen.has(c.id) && !c.archived && c.kind !== 'shell' && (c.preview ?? '').toLowerCase().includes(q)).sort((a, b) => b.lastEventAt - a.lastEventAt);
    return { chats: [...local.chats, ...more], projects: local.projects };
  }, [query, projects, sessions, attention, now]);
  if (hit.chats.length === 0 && hit.projects.length === 0) return <p className="empty empty-pad" data-testid="search-none">{W.search.none}</p>;
  return (
    <>
      {hit.chats.length > 0 ? (
        <Section title={W.search.chats(hit.chats.length)}>
          <ul className="list" data-testid="search-chats">
            {hit.chats.slice(0, 50).map((c) => (
              <li key={c.id}><a className={c.id === openId ? 'row row-two row-open' : 'row row-two'} href={hrefOf({ name: 'chat', id: c.id })} aria-current={c.id === openId ? 'page' : undefined}>
                <span className="row-main"><span dir="auto" className="row-title">{c.title || GLOSSARY.newChat}</span>
                  <span className="row-meta"><CliMark session={c} /><span className="shrink">{projects.find((p) => p.id === c.projectId && !p.quick)?.name ?? GLOSSARY.chats}</span><span>{when(c.lastEventAt, now)}</span></span></span>
                <Icon name="chevron" className="chev" /></a></li>
            ))}
          </ul>
          {hit.chats.length > 50 ? <p className="composer-note">{W.search.more(50, hit.chats.length)}</p> : null}
        </Section>
      ) : null}
      {hit.projects.length > 0 ? (
        <Section title={W.search.projects(hit.projects.length)}>
          <ul className="list">
            {hit.projects.map((r) => (
              <li key={r.project.id}><a className="row" href={hrefOf({ name: 'project', id: r.project.id })}>
                <span className="row-main"><span dir="auto" className="row-title">{r.project.name}</span><span className="row-sub">{W.projectFacts.chats(r.chats)}</span></span>
                <Icon name="chevron" className="chev" /></a></li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}

/** The one-line summary of a finished answer: its own first sentence, else Finished / Stopped with an error. */
function doneLine(session: Session, r: ChatResult | undefined, failed: boolean): string {
  if (failed) return r?.outcome === 'failed' || !r ? W.failed : r.spokenSummary ?? W.failed;
  return r?.spokenSummary ?? A.noSummary;
}

/**
 * IDX-922: the Inbox, the iPhone app's three groups from the same shared rules (`inboxV2Of`): Needs you (amber, oldest first), Running
 * (with how recently it moved) and Done today (the answer's own first sentence, files changed, unread dot). Rows never jump on a tap.
 * Projects moved to their own tab. The Mac's state is on top; nothing claims "nothing needs you" until the Mac said so.
 */
export function Home() {
  const projects = usePhone((s) => s.projects);
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const snoozes = usePhone((s) => s.snoozes);
  const catchUp = usePhone((s) => s.catchUp ?? []);
  const loadedAt = usePhone((s) => s.loadedAt);
  const state = usePhone((s) => s.conn);
  const known = useListsKnown();
  const fromCache = usePhone((s) => s.fromCache);
  const lastOnlineAt = usePhone((s) => s.lastOnlineAt);

  const wide = useWide();
  const route = useRoute();
  const deskOpen = useContext(DeskOpenContext);
  const openId = route.name === 'chat' ? route.id : deskOpen;
  const v2On = useV2((s) => s.on);
  const conn = useConn();
  const online = state === 'online';
  const turnKey = attention.map((a) => `${a.sessionId}:${a.kind}`).join(',');
  // IDX-674 P0: read the finished answers again whenever Home shows and whenever a chat finishes, waits or clears.
  useEffect(() => { if (online) void loadCatchUp(conn); }, [conn, online, turnKey]);
  // IDX-922: read each waiting chat's request so its card can show the command and answer it here.
  const waitingIds = inbox0Ids(attention);
  useEffect(() => { if (online && waitingIds) void loadWaiting(conn, waitingIds.split(',')); }, [conn, online, waitingIds]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), UNITS.secondMs * 30); return () => clearInterval(t); }, []);
  const inbox = useMemo(() => inboxV2Of({ attention, sessions, projects, snoozes }, now), [attention, sessions, projects, snoozes, now]);
  const results = useMemo(() => new Map(catchUp.map((r) => [r.sessionId, r])), [catchUp]);
  const [allRunning, setAllRunning] = useState(false);
  const [query, setQuery] = useState('');
  const running = allRunning ? inbox.running : inbox.running.slice(0, PHONE_WEB.runningMax);
  const nothingYet = loadedAt === null;
  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined): string | null => (p && !p.quick ? p.name : null);

  return (
    <main className="screen screen-root">
      <header className="large-bar">
        <h1>{W.title}</h1>
        <a className="icon-btn icon-btn-soft" href={hrefOf({ name: 'settings' })} aria-label={W.settingsButton} data-testid="open-settings"><Icon name="gear" /></a>
        {v2On ? <a className="icon-btn icon-btn-ink" href={hrefOf({ name: 'new-chat', projectId: '' })} aria-label={W.newChat} data-testid="v2-new-chat"><Icon name="plus" /></a> : null}
      </header>
      <MacCard />
      {nothingYet || Object.keys(sessions).length === 0 ? null : (
        <div className="search" role="search">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} placeholder={W.search.placeholder} aria-label={W.search.placeholder} data-testid="inbox-search" enterKeyHint="search" />
          {query ? <button type="button" className="btn btn-quiet search-clear" data-testid="search-clear" onClick={() => setQuery('')}>{W.search.clear}</button> : null}
        </div>
      )}
      {!nothingYet && query.trim() ? <SearchResults query={query} now={now} /> : nothingYet ? (state === 'connecting' || state === 'online' ? <Skeleton lists /> : <p className="empty empty-pad" data-testid="lists-unknown">{W.mac.unknown}</p>) : (
        <>
          {inbox.needsYou.length > 0 ? (
            <Section title={wide ? PHONE_V2.copy.search.stateLabel.needs : W.needCount(inbox.needsYou.length)}>
              <div className="cards" data-testid="needs-you">{inbox.needsYou.map((r) => <NeedsCard key={r.session.id} row={r} now={now} current={r.session.id === openId} />)}</div>
            </Section>
          ) : inbox.running.length > 0 || inbox.done.length > 0 ? null : (known || fromCache || state === 'offline') ? (
            <div className="inbox-calm">
              <p className="empty quiet-line" data-testid="nothing-needs-you">{known ? A.nothingNeedsYou : W.nothingNeededAt(clock(fromCache ? loadedAt! : lastOnlineAt ?? loadedAt!))}</p>
            </div>
          ) : null}

          {inbox.running.length > 0 ? (
            <Section title={PHONE_V2.copy.running} tone="quiet">
              <ul className="list" data-testid="running">
                {running.map(({ session, project }) => (
                  <li key={session.id}>
                    <a className={session.id === openId ? 'row row-two row-open' : 'row row-two'} href={hrefOf({ name: 'chat', id: session.id })} aria-current={session.id === openId ? 'page' : undefined}>
                      <span className="status-mark" aria-hidden />
                      <span className="row-main">
                        <span dir="auto" className="row-title">{session.title || GLOSSARY.newChat}</span>
                        <span className="row-meta">
                          {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                          <span>{W.runningFor(openId === session.id || now - session.lastEventAt < UNITS.secondMs * 10 ? null : ago(session.lastEventAt, now))}</span>
                        </span>
                      </span>
                      <Icon name="chevron" className="chev" />
                    </a>
                  </li>
                ))}
              </ul>
              {inbox.running.length > running.length ? <button type="button" className="btn btn-quiet btn-wide" onClick={() => setAllRunning(true)}>{W.seeAll(inbox.running.length)}</button> : null}
            </Section>
          ) : null}

          {inbox.done.length > 0 ? (
            <Section title={W.doneToday} tone="quiet">
              {inbox.done.length === 0 ? <p className="empty">{W.doneEmpty}</p> : (
                <ul className="list" data-testid="done">
                  {inbox.done.map(({ session, project, unread, failed }) => {
                    const r = results.get(session.id);
                    const files = r ? filesLine(r) : null;
                    return (
                      <li key={session.id}>
                        <a className={session.id === openId ? 'row row-two row-open' : 'row row-two'} href={hrefOf({ name: 'chat', id: session.id })} aria-current={session.id === openId ? 'page' : undefined} data-unread={unread || undefined} data-testid="done-row">
                          <span className={`row-dot ${failed ? 'dot-danger' : unread ? 'dot-unread' : 'dot-none'}`} aria-hidden />
                          <span className="row-main">
                            <span dir="auto" className="row-title">{session.title || GLOSSARY.newChat}</span>
                            <span dir="auto" className={`row-summary${failed ? ' word-danger' : ''}`}>{doneLine(session, r, failed)}</span>
                            <span className="row-meta row-meta-wrap">
                              {unread ? <span className="word word-new" data-testid="chat-unread">{W.newReply}</span> : null}
                              {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                              {files ? <span>{files}</span> : null}
                              <span>{when(session.lastEventAt, now)}</span>
                            </span>
                          </span>
                          <Icon name="chevron" className="chev" />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
              {inbox.doneMore > 0 ? <a className="btn btn-quiet btn-wide" href={hrefOf({ name: 'projects' })}>{W.seeAll(inbox.done.length + inbox.doneMore)}</a> : null}
              <SnoozedList items={inbox.putAway.map((x) => ({ chat: x.session, snooze: x.snooze }))} hrefOf={(cid) => hrefOf({ name: 'chat', id: cid })} />
            </Section>
          ) : null}
        </>
      )}
    </main>
  );
}
