import { useEffect, useMemo, useState } from 'react';
import { inboxV2Of } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { hrefOf, loadCatchUp, useConn } from '../app';
import { usePhone } from '../store';
import { filesLine } from '../parts/ResultCard';
import { MacCard } from '../parts/MacCard';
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
export function Skeleton({ rows = PHONE_WEB.skeletonRows, label = W.loading }: { rows?: number; label?: string }) {
  return (
    <div className="skeleton" role="status" aria-label={label} data-testid="skeleton">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton-row"><i /><i /></div>)}
    </div>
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
  const v2On = useV2((s) => s.on);
  const conn = useConn();
  const online = state === 'online';
  const turnKey = attention.map((a) => `${a.sessionId}:${a.kind}`).join(',');
  // IDX-674 P0: read the finished answers again whenever Home shows and whenever a chat finishes, waits or clears.
  useEffect(() => { if (online) void loadCatchUp(conn); }, [conn, online, turnKey]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const inbox = useMemo(() => inboxV2Of({ attention, sessions, projects, snoozes }, now), [attention, sessions, projects, snoozes, now]);
  const results = useMemo(() => new Map(catchUp.map((r) => [r.sessionId, r])), [catchUp]);
  const [allRunning, setAllRunning] = useState(false);
  const running = allRunning ? inbox.running : inbox.running.slice(0, PHONE_WEB.runningMax);
  const nothingYet = loadedAt === null;
  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined): string | null => (p && !p.quick ? p.name : null);

  return (
    <main className="screen screen-root">
      <header className="large-bar">
        <h1>{W.title}</h1>
        {v2On ? <a className="icon-btn" href={hrefOf({ name: 'new-chat', projectId: '' })} aria-label={W.newChat} data-testid="v2-new-chat"><Icon name="compose" /></a> : null}
      </header>
      <MacCard />
      {nothingYet ? (state === 'connecting' || state === 'online' ? <Skeleton /> : <p className="empty empty-pad" data-testid="lists-unknown">{W.mac.unknown}</p>) : (
        <>
          {inbox.needsYou.length > 0 || known ? (
            <Section title={A.needsYou} count={inbox.needsYou.length} tone="needs">
              {inbox.needsYou.length === 0 ? <p className="empty" data-testid="nothing-needs-you">{A.nothingNeedsYou}</p> : (
                <ul className="list" data-testid="needs-you">
                  {inbox.needsYou.map((r) => {
                    const failed = r.item.kind === 'error';
                    return (
                      <li key={r.session.id}>
                        <a className="row row-two row-urgent" href={hrefOf({ name: 'chat', id: r.session.id })} data-kind={r.item.kind}>
                          <span className={`row-dot ${failed ? 'dot-danger' : 'dot-needs'}`} aria-hidden />
                          <span className="row-main">
                            <span dir="auto" className="row-title row-title-wrap">{r.session.title || GLOSSARY.newChat}</span>
                            <span className="row-meta">
                              <span className={`word ${failed ? 'word-danger' : 'word-needs'}`}>{failed ? A.failed : A.waiting}</span>
                              {projectName(r.project) ? <span className="shrink">{projectName(r.project)}</span> : null}
                              <span>{when(r.item.since, now)}</span>
                            </span>
                            {r.item.summary ? <span className={`row-detail${failed ? '' : ' mono'}`}>{r.item.summary}</span> : null}
                          </span>
                          <Icon name="chevron" className="chev" />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
          ) : null}

          {inbox.running.length > 0 ? (
            <Section title={PHONE_V2.copy.running} count={inbox.running.length} tone="quiet">
              <ul className="list" data-testid="running">
                {running.map(({ session, project }) => (
                  <li key={session.id}>
                    <a className="row row-two" href={hrefOf({ name: 'chat', id: session.id })}>
                      <span className="row-dot dot-working" aria-hidden />
                      <span className="row-main">
                        <span dir="auto" className="row-title">{session.title || GLOSSARY.newChat}</span>
                        <span className="row-meta">
                          <CliMark session={session} />
                          {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                          <span>{W.runningFor(ago(session.lastEventAt, now))}</span>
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

          {inbox.done.length > 0 || known ? (
            <Section title={W.doneToday} tone="quiet">
              {inbox.done.length === 0 ? <p className="empty">{W.doneEmpty}</p> : (
                <ul className="list" data-testid="done">
                  {inbox.done.map(({ session, project, unread, failed }) => {
                    const r = results.get(session.id);
                    const files = r ? filesLine(r) : null;
                    return (
                      <li key={session.id}>
                        <a className="row row-two" href={hrefOf({ name: 'chat', id: session.id })} data-unread={unread || undefined} data-testid="done-row">
                          <span className={`row-dot ${failed ? 'dot-danger' : unread ? 'dot-unread' : 'dot-none'}`} aria-hidden />
                          <span className="row-main">
                            <span dir="auto" className="row-title">{session.title || GLOSSARY.newChat}</span>
                            <span dir="auto" className={`row-summary${failed ? ' word-danger' : ''}`}>{doneLine(session, r, failed)}</span>
                            <span className="row-meta">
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
