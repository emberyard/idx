import { ALL_CHATS, LISTS, RECALL, RENDERER, SEARCH, WORDS, type AllChatsFilter } from '#config';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { MessagesSquare, Pin, PinOff } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RecallHit, SessionSearchHit } from '../host/rpc';
import { openPastChat } from '../recall/pastChat';
import { useArchive, useArchiveOps } from '../archive/useArchive';
import type { ArchiveEntry } from '../archive/entries';
import { useIndexNote } from './indexNote';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { ListAgentMark, RowAgentMark, RowMark, rowMarkKind } from '../sidebar/marks';
import { lookOf, stateOf } from '../ui/attentionVisual';
import { rowDot } from '../sidebar/rowDot';
import { useElementWidth } from '../lib/useElementWidth';
import { InlineEdit } from '../ui/InlineEdit';
import { useSidebarHold } from '../sidebar/stableOrder';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useChatAttention } from '../store/attention';
import { loadAllSessions } from '../store/hydrate';
import { useWaitingChats } from '../store/useWaiting';
import { Button, Card, Check, EmptyState, IconButton, PageHeader, SearchField, Segmented, Tooltip, Truncate, VirtualList, type VirtualListHandle } from '../ui';
import { Marked } from '../ui/Listbox';
import { RevealSlot } from '../ui/Reveal';
import { CliMark } from '../ui/CliMark';
import { useTryHideRev } from '../compare/tryHide';
import { isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { PastChatsTab } from '../projects/PastChatsTab';
import { ChatRowMenu } from './RowMenus';
import { type AllChatItem, filterCounts, liveItems, listChats, plainPreview, titleHas, toArchivedItem, toOutsideItem, withMatches } from './allChats';
import { fullTitle } from '../palette/palette';
import type { IdxStore } from '../store/store';
import { outsideCount, useOutsideIndexLoaded } from './outside';

const C = ALL_CHATS.copy;

/**
 * ticket 1580: the chats started outside the app that belong to this page's scope, newest first, read page by page from the host's whole-Mac index
 * (`recall.recent`, read-only; sub-agent and headless runs left out, chats the app also holds left out). The first page loads at once; "Show older chats…"
 * reads the next. Nothing is read while the index is off.
 */
function useOutsideChats(path: string | null, on: boolean): { items: AllChatItem[]; more: boolean; loadMore(): void; loading: boolean } {
  const client = useClient();
  const [hits, setHits] = useState<{ key: string; list: RecallHit[]; more: boolean; loading: boolean }>({ key: '', list: [], more: false, loading: false });
  const key = `${on ? 1 : 0}|${path ?? ''}`;
  const cursor = useRef<{ before: number; beforeId: string } | null>(null);
  const read = useCallback((first: boolean) => {
    const base: { limit: number; ownOnly: boolean; folder?: string; exact?: boolean; before?: number; beforeId?: string } = { limit: RECALL.recent.maxLimit, ownOnly: true };
    if (path !== null) { base.folder = path; base.exact = true; }
    if (!first && cursor.current) { base.before = cursor.current.before; base.beforeId = cursor.current.beforeId; }
    setHits((h) => ({ ...h, key, loading: true }));
    client.call('recall.recent', base).then((page) => {
      const last = page.at(-1);
      cursor.current = last ? { before: last.updatedAt, beforeId: last.id } : cursor.current;
      setHits((h) => ({ key, list: [...(first || h.key !== key ? [] : h.list), ...page.filter((x) => !x.held)], more: page.length >= RECALL.recent.maxLimit, loading: false }));
    }).catch(() => setHits((h) => ({ ...h, key, loading: false, more: false })));
  }, [client, path, key]);
  useEffect(() => { cursor.current = null; if (on) read(true); else setHits({ key, list: [], more: false, loading: false }); }, [on, key, read]);
  const fresh = hits.key === key;
  const items = useMemo(() => (fresh ? hits.list.map(toOutsideItem) : []), [fresh, hits.list]);
  return { items, more: fresh && hits.more, loadMore: () => read(false), loading: !fresh || hits.loading };
}

const NO_ENTRIES: readonly ArchiveEntry[] = [];

const canPick = (c: AllChatItem): boolean => !c.archived?.viaProject;

/** What the page showed when it was last left, per window: coming back (without new words or a filter) shows the same. */
interface Kept { scope: string; query: string; filter: AllChatsFilter; activeId: string | null }
const keptPages = new WeakMap<IdxStore, Kept>();

/**
 * ticket 1941: the words typed, searched in what was said: the message search of ⌘K (`session.search`), asked after a short pause. ticket 1946: an
 * answer counts only for the words and scope it was asked for, so no row (and no Return) is ever left over from the words before.
 */
function useMessageHits(query: string, projectId: string | null, /** The chats with no project: their own folders' ids, else null. */ only: string[] | null): { hits: SessionSearchHit[]; busy: boolean; failed: boolean; cut: boolean; retry(): void } {
  const client = useClient();
  const [again, setAgain] = useState(0);
  const trimmed = query.trim().slice(0, SEARCH.maxQueryChars);
  const q = trimmed.length >= SEARCH.minQueryChars && only?.length !== 0 ? trimmed : '';
  const onlyKey = only?.join('\n') ?? '';
  const key = `${projectId ?? ''}\n${onlyKey}\n${q}`;
  const [got, setGot] = useState<{ key: string; hits: SessionSearchHit[]; failed: boolean }>({ key: '', hits: [], failed: false });
  useEffect(() => {
    if (!q) return;
    let live = true;
    const timer = setTimeout(() => {
      client.call('session.search', { query: q, limit: ALL_CHATS.contentSearchLimit, perChat: true, ...(projectId ? { projectId } : {}), ...(onlyKey ? { projectIds: onlyKey.split('\n') } : {}) }).then(
        (hits) => { if (live) setGot({ key, hits: hits ?? [], failed: false }); },
        () => { if (live) setGot({ key, hits: [], failed: true }); },
      );
    }, ALL_CHATS.contentSearchDelayMs);
    return () => { live = false; clearTimeout(timer); };
  }, [client, q, projectId, onlyKey, key, again]);
  const answered = q !== '' && got.key === key;
  const hits = answered ? got.hits : [];
  return { hits, busy: q !== '' && !answered, failed: answered && got.failed, cut: hits.length >= SEARCH.perChatLimit, retry: () => { setGot({ key: '', hits: [], failed: false }); setAgain((n) => n + 1); } };
}

/** The columns of the table, one set of widths for the heading and every row: the mark, the title, the project, the state, and the age or the row's buttons. */
const COL = { mark: 'flex w-3 shrink-0 items-center justify-center', title: 'min-w-0 flex-1', project: 'hidden w-36 shrink-0 [overflow-wrap:anywhere] @xl/list:block @4xl/list:w-70', state: 'hidden w-20 shrink-0 @2xl/list:block', last: 'w-20 shrink-0' } as const;

const AGE = 'type-meta whitespace-nowrap tabular-nums text-subtle-foreground';

interface RowProps { c: AllChatItem; idx: number; domId: string; now: number; active: boolean; /** The highlight shows once the person has moved it or typed. */ lit: boolean; last: boolean; onOpen(idx: number): void; onHover(idx: number): void; /** ticket 1711: the Project column, on the every-project page only. */ showProject: boolean; /** ticket 1946: an archived chat's Restore. */ onRestore(c: AllChatItem): void; restoring: boolean; /** ticket 1946: in the Archived filter a row can be picked, for one Restore of many; null elsewhere. */ picked: boolean | null; onPick(c: AllChatItem): void }

/** One chat: state mark, the whole title, its project, its state in words, and the time; Pin and the chat's menu take the time's place on hover or keyboard focus. */
const ChatRow = memo(function ChatRow({ c, idx, domId, now, active, lit, last, onOpen, onHover, showProject, onRestore, restoring, picked, onPick }: RowProps) {
  const actions = useActions();
  const [renaming, setRenaming] = useState(false);
  const outside = c.kind === 'outside';
  // The state is the one attention state of an app chat; an outside chat has none the app could know.
  const att = useChatAttention(c.session?.id ?? '');
  const state = outside || c.archived ? 'quiet' : stateOf(att);
  // A chat that waits says what its sidebar row says: a usage limit and a restart cut are not "Failed".
  const dot = state !== 'quiet' && att.state === 'needs_you' && c.session ? rowDot({ status: c.session.status, attn: att, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: START_FAILURE.copy.sidebarState, lastError: c.session.lastError ?? null }) : null;
  const stateWord = dot ? dot.label : state === 'quiet' || state === 'bypass' ? '' : WORDS.state[state];
  const failed = state === 'failed' && c.session?.status === 'error' && dot?.kind !== 'limit';
  const mark = rowMarkKind(dot?.kind ?? lookOf(att).glyph);
  const pin = () => void actions.setPinned(c.id, !c.pinned);
  const age = formatAge(now - c.lastAt);
  const buttons = !c.archived && c.session !== undefined;
  // ticket 1946: an archived chat says why and when; a search says the line it found. Otherwise the row is its title, and what the chat did is in its hover.
  const second = c.match ? <span data-chat-match className="truncate type-meta text-subtle-foreground [&_mark]:bg-transparent [&_mark]:font-semibold"><Marked text={c.match.text} marks={c.match.marks} /></span>
    : c.note ? <span data-chat-archived className="truncate type-meta text-subtle-foreground">{c.note}</span> : null;
  return (
    <div id={domId} role="option" aria-selected={active && lit} data-all-chat={c.id} data-kind={c.kind} data-active={(active && lit) || undefined} data-archived={c.archived ? '' : undefined}
      onMouseEnter={() => onHover(idx)} onClick={() => onOpen(idx)}
      data-reveal-group="" data-reveal-on={active && lit ? '' : undefined}
      className={cn('group relative flex min-h-10 cursor-default items-center gap-3 py-0.5 transition-quick', !last && 'border-b border-separator', active && lit ? 'bg-overlay-hover' : 'hover:bg-overlay-hover')}>
      <span data-all-chats-state className={COL.mark} onClick={picked === null ? undefined : (e: MouseEvent) => e.stopPropagation()}>
        {picked !== null ? <Check aria-label={C.select(c.title)} checked={picked} onChange={() => onPick(c)} /> : outside || c.archived || !mark ? null : <RowMark kind={mark} label={stateWord} />}
      </span>
      <span data-chat-line className={cn(COL.title, 'flex flex-col')}>
        {renaming ? (
          <span onClick={(e: MouseEvent) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <InlineEdit value={c.title} label="Rename chat" className="w-full" onDone={(next) => { setRenaming(false); if (next && c.session) void actions.renameSession(c.session.id, next); }} />
          </span>
        ) : (
          <span className={cn('type-ui [overflow-wrap:anywhere]', c.archived ? 'text-muted-foreground' : 'text-foreground')}>
            {c.summary ? <Tooltip bare label={c.summary}><span data-chat-title>{c.title}</span></Tooltip> : <span data-chat-title>{c.title}</span>}
            {c.pinned ? <> <Tooltip bare label={C.pinnedGroup}><span data-testid="row-pinned-mark" role="img" aria-label={C.pinnedGroup} className="inline-flex align-middle"><Pin aria-hidden className="size-icon-status" /></span></Tooltip></> : null}
            {/* Lists leave the usual agent unmarked, so the mark takes room only for another one. */}
            <span data-all-chats-agent className="ml-1.5 inline-flex align-middle empty:hidden">{c.session ? <RowAgentMark session={c.session} /> : c.agent ? <ListAgentMark agent={c.agent} /> : null}</span>
          </span>
        )}
        {second}
      </span>
      {/* ticket 1711: the project a chat lives in, open as a tab or closed; a chat started outside the app says so here. */}
      {showProject ? <span data-col="project" data-testid="all-chats-project" className={cn(COL.project, 'type-meta text-subtle-foreground')}>
        {outside ? <Tooltip bare label={C.outsideHint}><span data-col="where">{[C.outsideApp, c.projectName].filter(Boolean).join(' \u00b7 ')}</span></Tooltip> : c.projectName}
      </span> : null}
      <span data-col="state" className={cn(COL.state, 'type-meta whitespace-nowrap', failed ? 'text-danger-text' /* Failed: the cross at the left says it too */ : state === 'needs' || state === 'failed' ? 'font-semibold text-attn-text' : 'text-subtle-foreground')}>
        {!showProject && outside ? <span data-col="where" className="text-subtle-foreground">{C.where.outside}</span> : stateWord}
      </span>
      {/* The row's buttons take the age's place while the row is hovered, focused or highlighted. */}
      <span className={cn(COL.last, 'flex h-7 items-center justify-end')}>
        {c.archived ? <span onClick={(e: MouseEvent) => e.stopPropagation()}><Button size="sm" variant="secondary" data-testid="all-chats-restore" disabled={restoring} aria-label={`${C.restore}: ${c.title}`} onClick={() => onRestore(c)}>{C.restore}</Button></span>
          : buttons ? (
            <RevealSlot className="justify-items-end" rest={<span data-col="last" className={AGE}>{age}</span>}>
              <span className="flex items-center gap-2" onClick={(e: MouseEvent) => e.stopPropagation()}>
                <Tooltip label={c.pinned ? C.unpinFromSidebar : C.pinToSidebar}>
                  <IconButton label={`${c.pinned ? C.unpinFromSidebar : C.pinToSidebar}: ${c.title}`} size="sm" variant="quiet" data-testid="all-chats-pin" onClick={pin}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
                </Tooltip>
                <ChatRowMenu session={c.session!} rename={() => setRenaming(true)} />
              </span>
            </RevealSlot>
          ) : <span data-col="last" className={AGE}>{age}</span>}
      </span>
    </div>
  );
});

/** ticket 1790: the highlighted chat beside the list on a wide page: what it did, its last message, Open and Pin. Only what the row already holds; nothing is read from the host. */
function PreviewPane({ c, now, onOpen, onRestore }: { c: AllChatItem | null; now: number; onOpen(): void; onRestore(c: AllChatItem): void }) {
  const actions = useActions();
  const P = C.preview;
  if (!c) return <aside data-testid="all-chats-preview" aria-label={P.label} className="flex w-2/5 shrink-0 flex-col gap-2 border-l border-border pl-5"><p className="type-meta text-muted-foreground">{P.empty}</p></aside>;
  const last = c.session ? plainPreview(c.session.preview ?? '').split('\n')[0]?.trim() ?? '' : '';
  return (
    <aside data-testid="all-chats-preview" data-preview-chat={c.id} aria-label={P.label} className="flex w-2/5 min-w-0 shrink-0 flex-col gap-3 overflow-y-auto border-l border-border pl-5">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="card-title text-foreground">{c.title}</h2>
        <p className="flex items-center gap-1.5 type-meta text-muted-foreground">
          {c.agent ? <CliMark agent={c.agent} always /> : null}
          <span>{P.meta([c.projectName, formatAge(now - c.lastAt)])}</span>
        </p>
      </div>
      {c.note ? <p className="type-meta text-muted-foreground">{c.note}</p> : null}
      {c.summary ? <section className="flex flex-col gap-1"><h3 className="group-label text-muted-foreground">{P.now}</h3><p data-testid="all-chats-preview-summary" className="type-ui text-foreground">{c.summary}</p></section> : null}
      {last && last !== c.summary ? <section className="flex flex-col gap-1"><h3 className="group-label text-muted-foreground">{P.lastMessage}</h3><p className="border-l border-border pl-3 type-ui text-muted-foreground">{last}</p></section> : null}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" data-testid="all-chats-preview-open" onClick={onOpen}>{C.open}</Button>
        {c.archived ? <Button size="sm" variant="quiet" onClick={() => onRestore(c)}>{C.restore}</Button>
          : c.session ? <Button size="sm" variant="quiet" data-testid="all-chats-preview-pin" onClick={() => void actions.setPinned(c.id, !c.pinned)}>{c.pinned ? C.unpinFromSidebar : C.pinToSidebar}</Button> : null}
      </div>
    </aside>
  );
}

/**
 * ticket 1580: All chats, in this window's main area (never a dialog; the sidebar stays). One chat per row, newest first: the app's own chats and the
 * ones started outside the app, marked and never in the sidebar. A search over titles and the one line of what the chat did; filters All, Pinned,
 * Archived and Outside with their counts (ticket 1946: archived chats close the list; looking at one never restores it). Open and Pin to sidebar show on hover and on keyboard focus. Virtualised: a project can hold 250 rows.
 */
export function AllChatsPage() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const startProject = useIdx((s) => s.chatsFor);
  const noProject = useIdx((s) => s.chatsNoProject);
  const opened = useIdx((s) => s.chatsOpened);
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return <AllChatsBody key={`${opened}:${startProject ?? ''}:${noProject}`} projectId={startProject} noProject={noProject && startProject === null} back={() => actions.openBrowser(null)} />;
}

function AllChatsBody({ projectId, noProject = false, back }: { projectId: string | null; /** ticket 1580: only the chats with no project (opened from the Chats side). */ noProject?: boolean; back(): void }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const profiles = useIdx((s) => s.profiles);
  const chatAgents = useIdx((s) => s.chatAgents);
  const waitingList = useWaitingChats();
  const waitingKey = waitingList.map((w) => w.sessionId).join('\n');
  const waiting = useMemo(() => new Set(waitingKey ? waitingKey.split('\n') : []), [waitingKey]);
  const store = useIdxStore();
  const startQuery = useIdx((s) => s.chatsStartQuery);
  const startFilter = useIdx((s) => s.chatsStartFilter);
  const scopeKey = `${projectId ?? ''}:${noProject}`;
  const [kept] = useState(() => { const k = keptPages.get(store); return !startQuery && startFilter === null && k?.scope === scopeKey ? k : null; });
  const [query, setQuery] = useState(kept?.query ?? startQuery);
  const [filter, setFilter] = useState<AllChatsFilter>(kept?.filter ?? startFilter ?? 'all');
  // ticket 1923: the highlight is a chat, not a row number, and no chat changes place under the pointer while agents write.
  const [activeId, setActiveId] = useState<string | null>(kept?.activeId ?? null);
  keptPages.set(store, { scope: scopeKey, query, filter, activeId });
  const listEl = useRef<HTMLDivElement>(null);
  const held = useSidebarHold(listEl);
  const sortedAt = useRef(new Map<string, number>());
  const handle = useRef<VirtualListHandle>(null);
  const pageEl = useRef<HTMLElement>(null);
  const pageW = useElementWidth(pageEl);
  // ticket 1790: an unmeasured page shows the list alone (the pane is an extra, never a flicker on mount).
  const wide = pageW !== null && pageW >= ALL_CHATS.previewMinPx;
  const searchEl = useRef<HTMLInputElement>(null);
  const hideRev = useTryHideRev();
  const scopeProject = projectId !== null ? projects[projectId] ?? null : null;
  const scopeId = scopeProject ? projectId : null;
  const path = scopeProject?.path ?? null;

  const index = useOutsideIndexLoaded();
  const outsideOn = index.on === true;
  const outside = useOutsideChats(scopeId === null ? null : path, outsideOn && !noProject && (scopeId === null || path !== null));
  const live = useMemo(() => liveItems({ sessions, projects, pendingArchive, profiles, chatAgents }, waiting, scopeId, noProject), [sessions, projects, pendingArchive, profiles, chatAgents, waiting, scopeId, noProject, hideRev]);
  const all = useMemo(() => {
    const rows = [...live, ...outside.items];
    if (!held) sortedAt.current = new Map();
    return rows.map((c) => {
      const at = sortedAt.current.get(c.id);
      if (at === undefined) { sortedAt.current.set(c.id, c.lastAt); return c; }
      return held ? { ...c, lastAt: at } : c;
    });
  }, [live, outside.items, held]);
  // ticket 1946: archived chats are part of the list, after all the others.
  const archiveData = useArchive();
  const archive = archiveData.data?.entries ?? NO_ENTRIES;
  const inArchived = archiveData.data?.inArchivedProjects ?? NO_ENTRIES;
  const idleDays = archiveData.data?.idleDays ?? 0;
  const only = useMemo(() => (noProject ? [
    ...Object.values(projects).filter((p) => isQuickChat(p)).map((p) => p.id),
    ...archive.filter((e) => e.kind === 'project' && e.group === 'Chats').map((e) => e.id),
  ] : null), [noProject, projects, archive]);
  const search = useMessageHits(query, scopeId, only);
  const archivedRows = useMemo(() => {
    const listed = new Set(live.map((c) => c.id));
    return [...archive, ...inArchived]
      .filter((e) => (e.kind === 'session' || e.group === 'Chats') && !listed.has(e.id) && (scopeId === null || e.projectId === scopeId) && (!only || only.includes(e.projectId)))
      .map((e) => toArchivedItem(e, profiles, idleDays));
  }, [archive, inArchived, live, scopeId, only, profiles, idleDays]);
  const searched = useMemo(() => {
    const rows = [...all, ...archivedRows];
    return search.hits.length === 0 ? rows : withMatches(rows, search.hits, projects, !noProject);
  }, [all, archivedRows, search.hits, projects, noProject]);
  const list = useMemo(() => listChats(searched, { filter, query }), [searched, filter, query]);
  const outsideTotal = outsideOn && !noProject ? outsideCount(index, scopeId === null ? null : path) : null;
  const counts = useMemo(() => filterCounts(searched, query, outsideTotal), [searched, query, outsideTotal]);

  const found = activeId === null ? -1 : list.findIndex((c) => c.id === activeId);
  const active = Math.max(0, found);
  const listRef = useRef(list);
  listRef.current = list;
  const toTop = (): void => handle.current?.scrollToIndex(0);
  const type = (q: string): void => { setQuery(q); toTop(); };
  const select = useCallback((i: number): void => { const c = listRef.current[i]; if (c) setActiveId(c.id); }, []);
  // Back on the page: bring the kept row into view, once it is listed (message hits and archived chats arrive a moment later).
  const toShow = useRef(kept?.activeId ?? null);
  useEffect(() => {
    if (!toShow.current || toShow.current !== activeId || found < 0) return;
    toShow.current = null;
    handle.current?.scrollToIndex(found);
  }, [found, activeId]);

  const ops = useArchiveOps();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [restoring, setRestoring] = useState(false);
  const restore = useCallback(async (rows: readonly AllChatItem[]) => {
    setRestoring(true);
    const done = await ops.restore(rows.flatMap((c) => (c.archived ? [c.archived] : [])));
    const keys = new Set(done.map((e) => e.key));
    setPicked((p) => new Set([...p].filter((id) => !rows.some((c) => c.id === id && c.archived && keys.has(c.archived.key)))));
    setRestoring(false);
  }, [ops]);
  const restoreOne = useCallback((c: AllChatItem) => void restore([c]), [restore]);
  const pick = useCallback((c: AllChatItem) => setPicked((p) => { const n = new Set(p); if (!n.delete(c.id)) n.add(c.id); return n; }), []);
  // Only what is on screen is ever restored: a pick the words no longer show is not counted.
  const picking = filter === 'archived';
  // ticket 1973: a chat that is out of sight only because its project is archived is restored one at a time: it brings the whole project back.
  const pickable = picking ? list.filter(canPick) : [];
  const chosen = pickable.filter((c) => picked.has(c.id));
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;

  const open = useCallback((idx: number) => {
    const c = list[idx];
    if (!c) return;
    const last = keptPages.get(store);
    if (last) keptPages.set(store, { ...last, activeId: c.id });
    // A chat named by the words opens where it was left; only words that are not in its name jump to the line.
    const h = c.match && (c.kind === 'outside' || !titleHas(query, fullTitle(c.title, c.session?.preview))) ? c.match.hit : undefined;
    // ticket 1946: an archived chat is read, never restored by looking at it.
    if (c.archived) { void (h && c.session && !h.messageId.startsWith('past:') ? actions.revealMessage({ projectId: c.archived.projectId, sessionId: c.session.id, messageId: h.messageId, ts: h.ts }) : actions.openChat(c.archived.projectId, c.session?.id)); return; }
    // ticket 1941: a chat found by what was said opens at that message, like ⌘K.
    if (h?.outside) { actions.openImport(h.projectId, { cli: h.outside.cli, nativeId: h.outside.nativeId }); return; }
    if (h?.past) { openPastChat(h.past.id, h.past.seq, query.trim()); return; }
    if (h && c.project && !h.messageId.startsWith('past:')) { void actions.revealMessage({ projectId: c.project.id, sessionId: c.id, messageId: h.messageId, ts: h.ts, term: query.trim() }); return; }
    if (c.hit) { openPastChat(c.hit.id, c.hit.seq, ''); return; }
    if (c.project) void actions.openChat(c.project.id, c.id);
  }, [list, actions, query, store]);
  const move = useCallback((i: number) => { select(i); handle.current?.scrollToIndex(i); }, [select]);
  const hover = select;

  const keys = (e: KeyboardEvent<HTMLElement>, inSearch: boolean) => {
    const n = list.length;
    if (e.key === 'Escape') {
      if (query) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
      return; // the page's own Esc goes back
    }
    if (n === 0) return;
    const to = (i: number) => move(Math.max(0, Math.min(n - 1, i)));
    // With no highlight drawn yet, the first step lands on the first row, not past it.
    const from = lit ? active : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); to(from + (e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); to(from + (e.key === 'PageDown' ? LISTS.overscanRows : -LISTS.overscanRows)); }
    else if ((e.key === 'Home' || e.key === 'End') && !inSearch) { e.preventDefault(); to(e.key === 'Home' ? 0 : n - 1); }
    else if (e.key === 'Enter' && (inSearch || (e.target as HTMLElement).getAttribute('role') === 'listbox')) { e.preventDefault(); open(active); }
  };

  // ticket 1899: Outside, over every folder, is the list of chats saved on this Mac (search in their words, by folder, by tool, Resume); it was a second page under Projects.
  const saved = filter === 'outside' && scopeId === null && !noProject;
  const listId = useId();
  const rowId = (i: number) => `${listId}-${list[i]?.id ?? i}`;
  const scope = scopeProject ? projectLabel(scopeProject) : noProject ? C.noProjectScope : C.allScope;
  const total = counts.all;
  const hiddenProjects = scopeId === null && !noProject ? archive.filter((e) => e.kind === 'project' && e.group !== 'Chats').length : 0;
  const indexNote = useIndexNote(query.trim().length >= SEARCH.minQueryChars, query);
  const filterWord = C.filters[filter];
  // ticket 2043: an empty filter is not drawn. All always is, and the one in use; Outside stays while the saved chats could not be counted.
  const have = useMemo(() => filterCounts(searched, '', outsideTotal), [searched, outsideTotal]);
  const filters = ALL_CHATS.filters.filter((f) => f === 'all' || f === filter || have[f] > 0
    || (f === 'archived' && (hiddenProjects > 0 || archiveData.status !== 'ready'))
    || (f === 'outside' && scopeId === null && !noProject && (index.on !== true || outside.loading)));
  const showProject = scopeId === null && !noProject;
  const lit = found >= 0 || query !== '';
  const footer = [
    search.failed && list.length > 0, search.cut, indexNote, archiveData.status === 'error', picking && hiddenProjects > 0,
    outside.more && filter !== 'pinned' && filter !== 'archived',
    !saved && (index.on === false || (outsideOn && outside.loading && outside.items.length === 0)),
  ].some(Boolean);
  return (
    <section ref={pageEl} aria-label={C.title} data-all-chats-page data-flip-deep="parts" data-testid="all-chats-page" data-wide={wide || undefined}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); back(); } }}
      className="@container flex h-full min-h-0 w-full flex-col px-page-gutter pt-4 pb-5">
      <div className={cn('mx-auto flex min-h-0 w-full flex-1 flex-col gap-4', !wide && !saved && 'max-w-all-chats')}>
        {/* The counts are on the filters; a scope that is not every project is said under the title. */}
        <PageHeader testId="all-chats-header" title={C.title} description={scopeProject || noProject ? <span data-testid="all-chats-summary">{scope}</span> : undefined} />
        {saved ? null : <SearchField className="shrink-0" label={C.search} placeholder={C.search} value={query} onValueChange={type} autoFocus inputRef={searchEl}
          onKeyDown={(e) => keys(e, true)} inputProps={{ 'data-browser-search': '' }}
          listbox={{ expanded: list.length > 0, controls: listId, activeId: list.length > 0 ? rowId(active) : null }} />}
        <div className="flex shrink-0 items-center" data-testid="all-chats-filters">
          <Segmented label={C.filterLabel} look="well" value={filter} onValueChange={(f: AllChatsFilter) => { setFilter(f); setActiveId(null); toTop(); }}
            options={filters.map((f) => ({ value: f, label: C.counted(C.filters[f], counts[f]), testId: `all-chats-filter-${f}` }))} />
        </div>
        {pickable.length > 0 ? (
          <div className="flex shrink-0 items-center gap-3 px-4" data-testid="all-chats-bulk">
            <label className="flex items-center gap-1.5 type-meta text-muted-foreground"><Check checked={allPicked} aria-label={C.selectAll} onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((c) => c.id)))} />{C.selectAll}</label>
            {chosen.length > 0 ? <Button size="sm" variant="secondary" disabled={restoring} onClick={() => void restore(chosen)}>{C.restoreSelected(chosen.length)}</Button> : null}
          </div>
        ) : null}
        {saved ? <PastChatsTab initialQuery={query} onQueryChange={setQuery} /> : <div className="-mt-1 flex min-h-0 min-w-0 flex-1 gap-5">
          <div ref={listEl} className="@container/list flex min-h-0 min-w-0 flex-1 flex-col">
            {list.length === 0 ? (
              <EmptyState variant="page" icon={MessagesSquare} title={search.busy ? SEARCH.copy.searching : picking && archiveData.status === 'loading' ? C.archivedLoading : query.trim() ? C.noMatch(query.trim()) : filter === 'all' ? C.empty : C.filterEmpty(filterWord)}
                description={search.busy ? null : search.failed ? C.searchFailed : query.trim() ? SEARCH.copy.notSearched : filter === 'all' ? C.emptyHint : null}
                action={search.failed && !search.busy ? <Button size="sm" variant="secondary" onClick={search.retry}>{C.reader.retry}</Button> : undefined} />
            ) : (
              <Card data-all-chats-table padded={false} className="flex min-h-0 flex-col"><div className="flex min-h-0 flex-col px-4">
                <div aria-hidden className="flex h-8 shrink-0 items-center gap-3 border-b border-separator text-meta font-medium text-subtle-foreground">
                  <span className={COL.mark} />
                  <span className={COL.title}>{C.columns.chat}</span>
                  {showProject ? <span className={COL.project}>{C.columns.project}</span> : null}
                  <span className={COL.state}>{C.columns.state}</span>
                  <span className={cn(COL.last, 'text-right whitespace-nowrap')}>{C.columns.last}</span>
                </div>
                <VirtualList handle={handle} items={list} rowPx={ALL_CHATS.rowPx} measure id={listId} role="listbox" label={C.title} tabIndex={0}
                  activeId={rowId(active)} onKeyDown={(e) => keys(e, false)} className="min-h-0 focus-ring-inset outline-none" getKey={(c) => c.id}
                  renderRow={(c, idx) => <>
                    {/* ticket 1946: the archived chats close the list; one quiet word says so, or "newest first" would seem to break. */}
                    {filter === 'all' && c.archived && idx > 0 && !list[idx - 1]!.archived ? <div aria-hidden data-all-chats-archived-head className="flex h-8 items-end border-b border-separator pb-1 text-meta font-medium text-subtle-foreground">{C.filters.archived}</div> : null}
                    <ChatRow c={c} idx={idx} domId={rowId(idx)} now={now} active={idx === active} lit={lit} last={idx === list.length - 1} onOpen={open} onHover={hover} showProject={showProject} onRestore={restoreOne} restoring={restoring} picked={picking && canPick(c) ? picked.has(c.id) : null} onPick={pick} />
                  </>} />
              </div></Card>
            )}
            {footer ? (
              <footer className="flex shrink-0 flex-wrap items-center gap-3 px-4 pt-2 type-caption text-muted-foreground">
                {saved ? null : index.on === false ? <span data-testid="all-chats-outside-off" className="whitespace-normal">{C.outsideOff}</span>
                  : outsideOn && outside.loading && outside.items.length === 0 ? <span role="status">{C.outsideLoading}</span> : null}
                {search.failed && list.length > 0 ? <><span role="status">{C.searchFailed}</span><Button size="sm" variant="quiet" onClick={search.retry}>{C.reader.retry}</Button></> : null}
                {search.cut ? <span role="status" data-testid="all-chats-cut">{C.cut(SEARCH.perChatLimit)}</span> : null}
                {indexNote ? <span role="status" data-testid="all-chats-index-note" className="min-w-0 truncate">{indexNote}</span> : null}
                {archiveData.status === 'error' ? <><span role="status">{C.archivedFailed}</span><Button size="sm" variant="quiet" onClick={archiveData.retry}>{C.reader.retry}</Button></> : null}
                {picking && hiddenProjects > 0 ? <Button size="sm" variant="quiet" data-testid="all-chats-archived-projects" onClick={() => actions.openArchivedProjects()}>{C.archivedProjects(hiddenProjects)}</Button> : null}
                {outside.more && filter !== 'pinned' && filter !== 'archived' ? <Button size="sm" variant="quiet" data-testid="all-chats-more" disabled={outside.loading} onClick={outside.loadMore}>{C.moreOutside}</Button> : null}
              </footer>
            ) : null}
          </div>
          {wide ? <PreviewPane c={list[active] ?? null} now={now} onOpen={() => open(active)} onRestore={restoreOne} /> : null}
        </div>}
      </div>
    </section>
  );
}
