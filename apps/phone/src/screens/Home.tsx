import { useEffect, useMemo, useState } from 'react';
import { APPROVAL_TEST_IDS, inboxV2Of, lowRiskBatch, phoneShip, rpcReason, safeBatchOf, searchLocal } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { hrefOf, loadCatchUp, loadHome, loadWaiting, useConn, useRoute, useSplit } from '../app';
import { stageDraft } from '../share';
import { usePhone } from '../store';
import { MacCard, clock } from '../parts/MacCard';
import { ALLOW_ALL_SAFE } from '@idx/protocol/config-allow-all-safe';
import { filesLine } from '../parts/ResultCard';
import { pressPendingAllowAll, riskFor } from '../parts/Approve';
import { NeedsCard } from '../parts/NeedsCard';
import { MacRowParts, MacRowTag } from '../parts/MacOnly';
import { Icon } from '../parts/icons';
import { PrChip } from '../parts/PrChip';
import { useAttentionLoad, useNeedsFacts } from '../attention';
import { usePr } from '../ship';
import { CliMark, ModelMark, Section, SnoozedList, shortModel, when } from '../parts/ui';
import { Badge, Button, ButtonLink, EmptyAction, EmptyBlock, EmptyState, Loader, RowFlag, RowLead, RowLink, RowMain, RowMeta, RowPr, RowSub, RowSummaryText, RowTitle, SearchField, Skeleton as SkeletonRows } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { useV2 } from '../v2';
import { useLeaving } from '../leaving';

/** How long a card that went away stays for its exit (the panel motion token, 220 ms). */
const LEAVE_MS = 220;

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
        <EmptyState lead>{rpcReason(failed).text}</EmptyState>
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
                  <RowMeta><CliMark session={c} /><ModelMark session={c} />{shortModel(c.model) ? <span>{shortModel(c.model)}</span> : null}<span className="shrink">{projects.find((p) => p.id === c.projectId && !p.quick)?.name ?? GLOSSARY.chats}</span><span>{when(c.lastEventAt, now)}</span></RowMeta></RowMain>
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
function doneLine(session: Session, r: ChatResult | undefined, failed: boolean, loaded: boolean): string | null {
  if (failed) return r?.outcome === 'failed' || !r ? PHONE_WORDS.state.failed : r.spokenSummary ?? PHONE_WORDS.state.failed;
  // Ticket 1818: "no message" is only true once the Mac has answered and this chat's result is there with no sentence. Before that the line says it is loading; a chat finished before the last Clear has no result here and says nothing.
  if (!loaded) return W.resultLoading;
  if (!r) return null;
  return r.spokenSummary ?? W.noMessage;
}

/**
 * IDX-922: the Inbox, the iPhone app's three groups from the same shared rules (`inboxV2Of`): Needs you (amber, oldest first), Running
 * (with how recently it moved) and Done today (the answer's own first sentence, files changed, unread dot). Rows never jump on a tap.
 * Projects moved to their own tab. The Mac's state is on top; nothing claims "nothing needs you" until the Mac said so.
 */
/** On a tablet or a computer the chat open beside the list is marked; its card shrinks to a quiet row (the decision lives in the open chat). */
export function Home() {
  const projects = usePhone((s) => s.projects);
  const sessions = usePhone((s) => s.sessions);
  const attention = usePhone((s) => s.attention);
  const snoozes = usePhone((s) => s.snoozes);
  const catchUp = usePhone((s) => s.catchUp ?? []);
  const catchUpLoaded = usePhone((s) => s.catchUpLoaded === true);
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
  // Every waiting request, newest by project, each with its own buttons. The order is decided once in needsYou.
  const waiting = usePhone((s) => s.waiting);
  const needs = inbox.needsYou;
  // IDX-1592: with two or more waiting every request is one compact row; a tap opens that one as the full card (one at a time).
  const [expanded, setExpanded] = useState<string | null>(null);
  const compactCards = needs.length >= A.triage.compactMin;
  // IDX-1256: an answered card fades out instead of vanishing.
  const leavingNeeds = useLeaving(needs, (r) => r.session.id, LEAVE_MS);
  // IDX-1529: the one "Allow all safe" rule, shared with the iPhone app (the Mac's low verdict AND the shared low tier).
  const lowBatch = useMemo(() => safeBatchOf(needs.map((row) => row.session.id), waiting).map(({ requestId, sessionId, permission: p }) => (
    { requestId, sessionId, risk: 'low' as const, title: p.title ?? p.displayName ?? p.tool })), [needs, waiting]);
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
  // IDX-1256: beside an open chat (tablet, computer) the list marks the chat on the right.
  const split = useSplit();
  const route = useRoute();
  const openId = split && (route.name === 'chat' || route.name === 'changes') ? route.id : null;
  const here = (id: string): 'page' | undefined => (id === openId ? 'page' : undefined);
  return (
    <main className={`screen screen-root${split ? ' in-pane' : ''}`}>
      <div className="list-col">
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
        : split && state === 'unpaired' ? null /* the right pane says how to pair again */ : <div style={state === 'unpaired' ? { marginTop: '34vh' } : undefined}><MacCard /></div>}
      {state === 'unpaired' || nothingYet || (!query && (split ? Object.keys(sessions).length < 2 : inbox.needsYou.length > 0 || Object.keys(sessions).length < 2)) ? null : (
        <SearchField icon={<Icon name="search" />} value={query} onChange={setQuery} clearLabel={W.search.clear} placeholder={W.search.placeholder} aria-label={W.search.placeholder} data-testid="inbox-search" enterKeyHint="search" />
      )}
      {state === 'unpaired' ? null : !nothingYet && query.trim() ? <SearchResults query={query} now={now} /> : nothingYet ? (state === 'connecting' || state === 'online' ? <Skeleton lists /> : <EmptyState variant="page" data-testid="lists-unknown">{W.mac.unknown}</EmptyState>) : (
        <>
          {inbox.needsYou.length > 0 ? (
            <Section title={W.needs.heading(load.count)} action={allowAll} tone="needs">
              <div className={`cards${needs.length === 1 ? ' cards-solo' : ''}`} data-testid="needs-you" aria-label={PHONE_WORDS.groups.needs}>{leavingNeeds.map(({ item: r, leaving }) => (leaving ? <div key={`gone-${r.session.id}`} className="leaving-wrap" data-leaving aria-hidden inert><NeedsCard row={r} now={now} quiet={r.session.id === openId} current={r.session.id === openId} result={results.get(r.session.id)} compact={compactCards && r.session.id !== expanded} /></div> : <NeedsCard key={r.session.id} row={r} now={now} quiet={r.session.id === openId} current={r.session.id === openId} result={results.get(r.session.id)} compact={compactCards && r.session.id !== expanded} onExpand={() => setExpanded(r.session.id)} {...(compactCards && r.session.id === expanded ? { onCollapse: () => setExpanded(null) } : {})} />))}</div>
            </Section>
          ) : inbox.running.length > 0 ? null : load.count === 0 && (known || fromCache || state === 'offline') ? (
            <EmptyAction style={split ? { width: '100%' } : { alignItems: 'center', textAlign: 'center', justifyContent: 'center', minHeight: '40vh', width: '100%' }}>
              {known && loadedAt ? <p className="mac-status-line" data-testid="mac-status-line">{`${W.mac.name} · ${W.mac.online} · ${PHONE_WEB.copy.time.checked(clock(loadedAt))}`}</p> : null}
              <EmptyState lead data-testid="nothing-needs-you">{known ? A.nothingNeedsYou : (Object.keys(sessions).length === 0 ? W.mac.unknown : W.nothingNeededAt(clock(fromCache ? loadedAt! : lastOnlineAt ?? loadedAt!)))}</EmptyState>
              {known && !split ? <ButtonLink variant="secondary" href={hrefOf({ name: 'new-chat', projectId: '' })} data-testid="start-chat">{W.startChat}</ButtonLink> : null}
            </EmptyAction>
          ) : null}

          {inbox.running.length > 0 ? (
            inbox.running.length === 1 ? (
            <ul className="list list-solo" data-testid="running" aria-label={PHONE_WORDS.groups.working}>
              {running.map(({ session, project }) => (
                <li key={session.id}>
                  <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} aria-current={here(session.id)}>
                    <RowLead aria-hidden><Loader /></RowLead>
                    <RowMain>
                      <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                      {session.preview ? <RowSummaryText dir="auto">{session.preview}</RowSummaryText> : null}
                      <MacRowParts session={session} />
                      <RowMeta>
                        <MacRowTag session={session} />
                        <CliMark session={session} />
                        <ModelMark session={session} />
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
                {running.map(({ session, project }) => (
                  <li key={session.id}>
                    <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} aria-current={here(session.id)}>
                      <RowLead aria-hidden><Loader /></RowLead>
                      <RowMain>
                        <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                        {session.preview ? <RowSummaryText dir="auto">{session.preview}</RowSummaryText> : null}
                        <MacRowParts session={session} />
                        <RowMeta>
                          <MacRowTag session={session} />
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
                        <RowLink size="lg" href={hrefOf({ name: 'chat', id: session.id })} aria-current={here(session.id)} data-unread={unread || undefined} data-testid="done-row">
                          <RowMain>
                            <RowTitle dir="auto">{session.title || GLOSSARY.newChat}</RowTitle>
                            {(() => { const line = doneLine(session, r, failed, catchUpLoaded); return line ? <RowSummaryText dir="auto" danger={failed} data-testid="done-line">{line}</RowSummaryText> : null; })()}
                            <PrWord id={session.id} />
                            <MacRowParts session={session} />
                            {unread ? <Badge status="new" data-testid="chat-unread">{PHONE_WORDS.state.new_reply}</Badge> : null}
                            <RowMeta wrap>
                              <MacRowTag session={session} />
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
    </main>
  );
}
