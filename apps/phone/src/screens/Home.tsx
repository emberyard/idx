import { useEffect, useMemo, useState } from 'react';
import { APPROVAL_TEST_IDS, inboxV2Of, lowRiskBatch, phoneShip, riskKind, searchLocal, swipeApprovable } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { go, hrefOf, loadCatchUp, loadChat, loadHome, loadWaiting, useConn } from '../app';
import { stageDraft } from '../share';
import { usePhone } from '../store';
import { MessageView, resultsOf } from '../parts/Message';
import { MacCard, clock } from '../parts/MacCard';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { filesLine } from '../parts/ResultCard';
import { pressPendingAllowAll, riskFor, ToolActions } from '../parts/Approve';
import { NeedsCard, byUrgency } from '../parts/NeedsCard';
import { Icon } from '../parts/icons';
import { PrChip } from '../parts/PrChip';
import { useAttentionLoad, useNeedsFacts } from '../attention';
import { usePr } from '../ship';
import { CliMark, Section, SnoozedList, ago, shortModel, statusWord, when } from '../parts/ui';
import { Badge, Button, ButtonLink, EmptyAction, EmptyBlock, EmptyState, IconButton, Loader, RowFlag, RowLead, RowLink, RowMain, RowMeta, RowPr, RowSub, RowSummaryText, RowTitle, SearchField, Skeleton as SkeletonRows, Textarea } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { useV2 } from '../v2';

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
      <EmptyAction role="alert" data-testid="lists-failed">
        <EmptyState lead>{failed}</EmptyState>
        <Button variant="primary" data-testid="lists-retry" onClick={() => { void loadHome(conn).catch((e: unknown) => usePhone.setState({ loadFailed: e instanceof Error ? e.message : String(e) })); }}>{PHONE_WORDS.buttons.tryAgain}</Button>
      </EmptyAction>
    );
  }
  return (
    <SkeletonRows rows={rows} label={label} />
  );
}

/** The chats waiting on a request (permission or question), as one stable key for the effect that reads their requests. */
const inbox0Ids = (attention: ReadonlyArray<{ sessionId: string; kind: string }>): string =>
  [...new Set(attention.filter((a) => a.kind === 'permission' || a.kind === 'question').map((a) => a.sessionId))].sort().join(',');

/** IDX-922: chats and projects on this phone whose name matches (the shared phone-core search, the iPhone Search tab's local half). */
function SearchResults({ query, now }: { query: string; now: number }) {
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
  if (hit.chats.length === 0 && hit.projects.length === 0) {
    return (
      <EmptyBlock>
        <EmptyState data-testid="search-none">{W.search.none}</EmptyState>
        <Button variant="primary" data-testid="search-new" onClick={() => { stageDraft(query); window.location.hash = '#/new-chat'; }}>{W.newChat}</Button>
      </EmptyBlock>
    );
  }
  return (
    <>
      {hit.chats.length > 0 ? (
        <Section title={W.search.chats(hit.chats.length)}>
          <ul className="list" data-testid="search-chats">
            {hit.chats.slice(0, 50).map((c) => (
              <li key={c.id}><RowLink size="lg" href={hrefOf({ name: 'chat', id: c.id })}>
                <RowMain><RowTitle dir="auto">{c.title || GLOSSARY.newChat}</RowTitle>
                  <RowMeta><CliMark session={c} />{shortModel(c.model) ? <span>{shortModel(c.model)}</span> : null}<span className="shrink">{projects.find((p) => p.id === c.projectId && !p.quick)?.name ?? GLOSSARY.chats}</span><span>{when(c.lastEventAt, now)}</span></RowMeta></RowMain>
                <Icon name="chevron" className="chev" /></RowLink></li>
            ))}
          </ul>
        </Section>
      ) : null}
      {hit.projects.length > 0 ? (
        <Section title={W.search.projects(hit.projects.length)}>
          <ul className="list">
            {hit.projects.map((r) => (
              <li key={r.project.id}><RowLink href={hrefOf({ name: 'project', id: r.project.id })}>
                <RowMain><RowTitle dir="auto">{r.project.name}</RowTitle><RowSub>{W.projectFacts.chats(r.chats)}</RowSub></RowMain>
                <Icon name="chevron" className="chev" /></RowLink></li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}

/** IDX-1166: a Done row's pull request, in the chip's words ("#894 ✕ Checks failing"), only when the Mac has already said there is one. Plain text: the row itself is the link. */
function PrWord({ id }: { id: string }) {
  const { pr, checks } = usePr(null, id, false);
  return pr ? <RowPr><PrChip ship={phoneShip(pr, checks)} plain /></RowPr> : null;
}

/** The one-line summary of a finished answer: its own first sentence, else Finished / Stopped with an error. */
function doneLine(session: Session, r: ChatResult | undefined, failed: boolean): string {
  if (failed) return r?.outcome === 'failed' || !r ? PHONE_WORDS.state.failed : r.spokenSummary ?? PHONE_WORDS.state.failed;
  return r?.spokenSummary ?? W.noMessage;
}

/**
 * IDX-922: the Inbox, the iPhone app's three groups from the same shared rules (`inboxV2Of`): Needs you (amber, oldest first), Running
 * (with how recently it moved) and Done today (the answer's own first sentence, files changed, unread dot). Rows never jump on a tap.
 * Projects moved to their own tab. The Mac's state is on top; nothing claims "nothing needs you" until the Mac said so.
 */
/** `openId`: in the tablet list, the chat open beside it. Its card shrinks to a marked row; the decision lives in the open chat. */
export function Home({ openId }: { openId?: string | undefined } = {}) {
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

  const conn = useConn();
  const online = state === 'online';
  const turnKey = attention.map((a) => `${a.sessionId}:${a.kind}`).join(',');
  // IDX-674 P0: read the finished answers again whenever Home shows and whenever a chat finishes, waits or clears.
  useEffect(() => { if (online) void loadCatchUp(conn); }, [conn, online, turnKey]);
  // IDX-922: read each waiting chat's request so its card can show the command and answer it here.
  const waitingIds = inbox0Ids(attention);
  useEffect(() => { if (online && waitingIds) void loadWaiting(conn, waitingIds.split(',')); }, [conn, online, waitingIds]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const load = useAttentionLoad();
  const facts = useNeedsFacts();
  const inbox = useMemo(() => inboxV2Of({ attention, sessions, projects, snoozes }, now, undefined, facts), [attention, sessions, projects, snoozes, now, facts]);
  const results = useMemo(() => new Map(catchUp.map((r) => [r.sessionId, r])), [catchUp]);
  const [allRunning, setAllRunning] = useState(false);
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const running = allRunning ? inbox.running : inbox.running.slice(0, PHONE_WEB.runningMax);
  // IDX-1180: every waiting request, most urgent first (serious, medium, question, low), each with its own buttons.
  const waiting = usePhone((s) => s.waiting);
  const needs = useMemo(() => byUrgency(inbox.needsYou, waiting), [inbox.needsYou, waiting]);
  const lowBatch = useMemo(() => needs.flatMap((row) => {
    const p = waiting[row.session.id];
    if (!p || riskFor(p) !== 'low' || !swipeApprovable(p)) return [];
    return [{ requestId: p.id, sessionId: row.session.id, risk: 'low' as const, title: p.title ?? p.displayName ?? p.tool }];
  }), [needs, waiting]);
  const allowAll = lowBatch.length > 0 ? (
    <Button variant="secondary" disabled={!online} data-testid={APPROVAL_TEST_IDS.allowAll} onClick={() => {
      if (!online) return;
      pressPendingAllowAll(lowRiskBatch(lowBatch).map((item) => {
        const title = lowBatch.find((row) => row.requestId === item.requestId)?.title;
        return title ? { ...item, title } : item;
      }));
    }}>{ALLOW_ALL_SAFE.copy.button(lowBatch.length)}</Button>
  ) : null;
  const nothingYet = loadedAt === null;
  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined): string | null => (p && !p.quick ? p.name : null);

  const v2On = useV2((s) => s.on);
  const wide = useWide();
  // A letter needs a chat that is waiting or working. Finished chats are the list, not an empty pane.
  const desk = wide && (inbox.needsYou.length > 0 || inbox.running.length > 0);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-desk', desk);
    return () => document.documentElement.removeAttribute('data-desk');
  }, [desk]);
  return (
    <main className={`screen screen-root${desk ? ' is-desk' : ''}`}>
      <div className="desk-col">
      <header className="large-bar">
        <div className="large-titles">
          <h1>{W.title}</h1>
          {state !== 'unpaired' && inbox.running.length > 0 ? <p className="glance" data-testid="inbox-glance">{W.glance(load.count, inbox.running.length)}</p> : null}
        </div>
        {state === 'unpaired' ? null : <a className="icon-btn icon-btn-tint" href={hrefOf({ name: 'settings' })} aria-label={W.settingsButton} data-testid="open-settings"><Icon name="gear" /></a>}
        {state !== 'unpaired' && v2On ? <a className="icon-btn icon-btn-tint" href={hrefOf({ name: 'new-chat', projectId: '' })} aria-label={W.newChat} data-testid="v2-new-chat"><Icon name="plus" /></a> : null}
      </header>
      {state === 'online' ? null : state === 'offline' && inbox.needsYou.length === 0 && load.count > 0
        ? <Section title={W.needs.heading(load.count)} tone="needs"><MacCard /></Section>
        : <div style={state === 'unpaired' ? { marginTop: '34vh' } : undefined}><MacCard /></div>}
      {state === 'unpaired' || nothingYet || (!query && (desk ? Object.keys(sessions).length < 2 : inbox.needsYou.length > 0 || Object.keys(sessions).length < 2)) ? null : (
        <SearchField icon={<Icon name="search" />} value={query} onChange={setQuery} clearLabel={W.search.clear} placeholder={W.search.placeholder} aria-label={W.search.placeholder} data-testid="inbox-search" enterKeyHint="search" />
      )}
      {state === 'unpaired' ? null : !nothingYet && query.trim() ? <SearchResults query={query} now={now} /> : nothingYet ? (state === 'connecting' || state === 'online' ? <Skeleton lists /> : <EmptyState variant="page" data-testid="lists-unknown">{W.mac.unknown}</EmptyState>) : (
        <>
          {inbox.needsYou.length > 0 ? (
            <Section title={W.needs.heading(load.count)} action={allowAll} tone="needs">
              <div className={`cards${needs.length === 1 ? ' cards-solo' : ''}`} data-testid="needs-you" aria-label={PHONE_WORDS.groups.needs}>{needs.map((r, i) => <NeedsCard key={r.session.id} row={r} now={now} quiet={wide || r.session.id === openId} current={(wide && i === 0) || r.session.id === openId} result={results.get(r.session.id)} />)}</div>
            </Section>
          ) : inbox.running.length > 0 ? null : load.count === 0 && (known || fromCache || state === 'offline') ? (
            <EmptyAction style={{ alignItems: 'center', textAlign: 'center', justifyContent: 'center', minHeight: '40vh', width: '100%' }}>
              {known && loadedAt ? <p className="mac-status-line" data-testid="mac-status-line">{`${W.mac.name} · ${W.mac.online} · ${PHONE_WEB.copy.time.checked(clock(loadedAt))}`}</p> : null}
              <EmptyState lead data-testid="nothing-needs-you">{known ? A.nothingNeedsYou : (Object.keys(sessions).length === 0 ? W.mac.unknown : W.nothingNeededAt(clock(fromCache ? loadedAt! : lastOnlineAt ?? loadedAt!)))}</EmptyState>
              {known ? <ButtonLink variant="secondary" href={hrefOf({ name: 'new-chat', projectId: '' })} data-testid="start-chat">{W.startChat}</ButtonLink> : null}
            </EmptyAction>
          ) : null}

          {inbox.running.length > 0 ? (
            inbox.running.length === 1 ? (
            <ul className="list list-solo" data-testid="running" aria-label={PHONE_WORDS.groups.working}>
              {running.map(({ session, project }, i) => (
                <li key={session.id}>
                  <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} data-open={wide && inbox.needsYou.length === 0 && i === 0 ? '' : undefined}>
                    <RowLead aria-hidden><Loader /></RowLead>
                    <RowMain>
                      <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                      {session.preview ? <RowSummaryText dir="auto">{session.preview}</RowSummaryText> : null}
                      <RowMeta>
                        <CliMark session={session} />
                        {shortModel(session.model) ? <span>{shortModel(session.model)}</span> : null}
                        {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                        <span>{when(session.lastEventAt, now)}</span>
                      </RowMeta>
                    </RowMain>
                    <Icon name="chevron" className="chev" />
                  </RowLink>
                </li>
              ))}
            </ul>
            ) : (
            <Section title={PHONE_WORDS.groups.working} count={inbox.running.length} tone="quiet">
              <ul className="list" data-testid="running">
                {running.map(({ session, project }, i) => (
                  <li key={session.id}>
                    <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} data-open={wide && inbox.needsYou.length === 0 && i === 0 ? '' : undefined}>
                      <RowLead aria-hidden><Loader /></RowLead>
                      <RowMain>
                        <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                        {session.preview ? <RowSummaryText dir="auto">{session.preview}</RowSummaryText> : null}
                        <RowMeta>
                          <CliMark session={session} />
                          {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                          <span>{when(session.lastEventAt, now)}</span>
                        </RowMeta>
                      </RowMain>
                      <Icon name="chevron" className="chev" />
                    </RowLink>
                  </li>
                ))}
              </ul>
              {inbox.running.length > running.length ? <Button variant="quiet" wide onClick={() => setAllRunning(true)}>{W.seeAll(inbox.running.length)}</Button> : null}
            </Section>
            )
          ) : null}

          {inbox.done.length > 0 || inbox.putAway.length > 0 ? (
            <Section title={PHONE_WORDS.groups.doneToday} tone="quiet">
              {inbox.done.length === 0 ? null : (
                <ul className="list" data-testid="done">
                  {inbox.done.map(({ session, project, unread, failed }) => {
                    const r = results.get(session.id);
                    const files = r ? filesLine(r) : null;
                    return (
                      <li key={session.id}>
                        <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} data-unread={unread || undefined} data-testid="done-row">
                          <RowMain>
                            <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                            <RowSummaryText dir="auto" danger={failed}>{doneLine(session, r, failed)}</RowSummaryText>
                            <PrWord id={session.id} />
                            {unread ? <Badge status="new" data-testid="chat-unread">{PHONE_WORDS.state.new_reply}</Badge> : null}
                            <RowMeta wrap>
                              {projectName(project) ? <span className="shrink">{projectName(project)}</span> : null}
                              {files ? <span>{files}</span> : null}
                              <span>{when(session.lastEventAt, now)}</span>
                            </RowMeta>
                          </RowMain>
                          {failed ? <RowFlag kind="danger" /> : null}
                          <Icon name="chevron" className="chev" />
                        </RowLink>
                      </li>
                    );
                  })}
                </ul>
              )}
              {inbox.doneMore > 0 ? <ButtonLink variant="quiet" wide href={hrefOf({ name: 'projects' })}>{W.seeAll(inbox.done.length + inbox.doneMore)}</ButtonLink> : null}
              <SnoozedList items={inbox.putAway.map((x) => ({ chat: x.session, snooze: x.snooze }))} hrefOf={(cid) => hrefOf({ name: 'chat', id: cid })} />
            </Section>
          ) : null}
        </>
      )}
      </div>
      {desk ? <DeskStage inbox={inbox} /> : null}
    </main>
  );
}

export function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return undefined;
    const mq = matchMedia('(min-width: 1100px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

/** Wide window: the list is a phone column. The rest of the window is that chat's thread, not a second copy of the card. */
function DeskStage({ inbox }: { inbox: ReturnType<typeof inboxV2Of> }) {
  const conn = useConn();
  const need = inbox.needsYou[0];
  const run = inbox.running[0];
  const focus = need?.session ?? run?.session;
  const focusId = focus?.id;
  const chat = usePhone((s) => (focusId ? s.chats[focusId] : undefined));
  useEffect(() => {
    if (!focusId) return undefined;
    if (usePhone.getState().chats[focusId]?.loaded) return undefined;
    void loadChat(conn, focusId).catch(() => undefined);
    return undefined;
  }, [conn, focusId]);
  const waiting = usePhone((s) => (need ? s.waiting[need.session.id] : undefined));
  const command = waiting && !waiting.isQuestion ? waiting.description : undefined;
  const ask = waiting?.title ?? waiting?.displayName ?? waiting?.tool;
  const reason = waiting?.risk?.reason && waiting.risk.reason !== ask ? waiting.risk.reason : null;
  const messages = chat?.messages ?? [];
  const results = useMemo(() => resultsOf(messages), [messages]);
  const kicker = need
    ? [need.project && !need.project.quick ? need.project.name : null, when(need.item.since, Date.now())].filter(Boolean).join(' · ')
    : run ? [run.project && !run.project.quick ? run.project.name : null, statusWord(run.session.status), when(run.session.lastEventAt, Date.now())].filter(Boolean).join(' · ') : '';
  return (
    <aside className="desk-stage" data-testid="desk-stage">
      {focus ? (
        <div className="desk-read">
          {need && kicker ? <p className="desk-kicker">{kicker}</p> : null}
          <h2 dir="auto">{ask || focus.title || GLOSSARY.newChat}</h2>
          <div className="desk-side">
          {command ? <pre className="cmd-text"><code>{command}</code></pre> : null}
          {reason ? <p className="desk-note" dir="auto">{reason}</p> : null}
          {!need && run ? <p className="working" role="status" data-testid="desk-working"><span className="pulse" aria-hidden />{kicker}</p> : null}
          {!need && run && messages.length === 0 && run.session.preview ? <p className="desk-note" dir="auto">{run.session.preview}</p> : null}
          {need && waiting && (swipeApprovable(waiting) || (riskKind(waiting) === 'high' && !waiting.isQuestion && !waiting.elicitation)) ? (
            <div className="desk-decide">
              <ToolActions p={waiting} sessionId={need.session.id} variant="inbox" onLater={() => { void conn.call('snooze.set', { sessionId: need.session.id, wakeAt: null }).catch(() => undefined); }} onReview={() => go({ name: 'chat', id: need.session.id })} />
            </div>
          ) : need ? (
            <div className="desk-decide">
              <div className="actions actions-row">
                <Button variant="primary" data-testid="open" onClick={() => go({ name: 'chat', id: need.session.id })}>{ask || focus.title || GLOSSARY.newChat}</Button>
              </div>
            </div>
          ) : null}
          </div>
          {messages.length > 0 ? (
            <div className="desk-thread" data-testid="desk-thread">
              {messages.map((m) => <MessageView key={m.id} m={m} results={results} />)}
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

function DeskReply({ id }: { id: string }) {
  const conn = useConn();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <form className="composer desk-reply" data-testid="desk-reply" onSubmit={(e) => {
      e.preventDefault();
      const t = text.trim();
      if (!t || busy) return;
      setBusy(true);
      setFailed(null);
      void conn.call('session.send', { id, input: { text: t } }).then(() => { go({ name: 'chat', id }); }).catch((err: unknown) => {
        setFailed(err instanceof Error ? err.message : String(err));
        setBusy(false);
      });
    }}>
      {failed ? <p className="error-text" role="alert">{failed}</p> : null}
      <div className="composer-row">
        <Textarea bare aria-label={A.messagePlaceholder} placeholder={A.messagePlaceholder} rows={1} value={text} data-testid="desk-composer" onChange={(e) => setText(e.target.value)} enterKeyHint="send" />
        {text.trim() || busy ? <IconButton type="submit" round="primary" data-testid="desk-send" aria-label={PHONE_WORDS.buttons.send} disabled={busy}><Icon name="up" /></IconButton> : null}
      </div>
    </form>
  );
}
