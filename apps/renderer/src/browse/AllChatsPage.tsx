import { ALL_CHATS, ATTENTION_STATE, LISTS, RECALL, RENDERER, SEARCH, type AllChatsFilter } from '#config';
import { MessagesSquare, Pin, PinOff, SquareArrowOutUpRight } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RecallHit, SessionSearchHit } from '../host/rpc';
import { openPastChat } from '../recall/pastChat';
import { useArchive, useArchiveOps } from '../archive/useArchive';
import type { ArchiveEntry } from '../archive/entries';
import { useIndexNote } from './indexNote';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { ChatMark, ListAgentMark, RowAgentMark } from '../sidebar/marks';
import { lookOf } from '../ui/attentionVisual';
import { useElementWidth } from '../lib/useElementWidth';
import { InlineEdit } from '../ui/InlineEdit';
import { useSidebarHold } from '../sidebar/stableOrder';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useChatAttention } from '../store/attention';
import { loadAllSessions } from '../store/hydrate';
import { useWaitingChats } from '../store/useWaiting';
import { Button, Check, EmptyState, IconButton, PageHeader, SearchField, Tabs, Tooltip, Truncate, VirtualList, type VirtualListHandle } from '../ui';
import { Marked } from '../ui/Listbox';
import { CliMark } from '../ui/CliMark';
import { useTryHideRev } from '../compare/tryHide';
import { isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { PastChatsTab } from '../projects/PastChatsTab';
import { ChatRowMenu } from './RowMenus';
import { type AllChatItem, filterCounts, liveItems, listChats, plainPreview, titleHas, toArchivedItem, toOutsideItem, withMatches } from './allChats';
import { fullTitle } from '../palette/palette';
import type { IdxStore } from '../store/store';
import { outsideCount, useOutsideIndexLoaded } from './outside';
import { dayLines, firstChat, stepChat, type ListLine } from './dayLines';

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

interface RowProps { c: AllChatItem; idx: number; domId: string; now: number; active: boolean; onOpen(idx: number): void; onHover(idx: number): void; /** ticket 1711: the Project column, on the every-project page only. */ showProject: boolean; /** ticket 1946: an archived chat's Restore. */ onRestore(c: AllChatItem): void; restoring: boolean; /** ticket 1946: in the Archived filter a row can be picked, for one Restore of many; null elsewhere. */ picked: boolean | null; onPick(c: AllChatItem): void }

/** One chat: agent mark, title over the one line of what it did, where it started, its state, the time, and Pin to sidebar / Open on hover or keyboard focus. */
const ChatRow = memo(function ChatRow({ c, idx, domId, now, active, onOpen, onHover, showProject, onRestore, restoring, picked, onPick }: RowProps) {
  const actions = useActions();
  const [renaming, setRenaming] = useState(false);
  const outside = c.kind === 'outside';
  // The state is the one attention state of an app chat (ATTENTION_STATE words); an outside chat has none the app could know.
  const att = useChatAttention(c.session?.id ?? '');
  const stateWord = outside || c.archived ? '' : ATTENTION_STATE.states[att.state].word;
  const look = lookOf(att);
  const pin = () => void actions.setPinned(c.id, !c.pinned);
  return (
    <div id={domId} role="option" aria-selected={active} data-all-chat={c.id} data-kind={c.kind} data-active={active || undefined} data-archived={c.archived ? '' : undefined}
      onMouseEnter={() => onHover(idx)} onClick={() => onOpen(idx)}
      data-reveal-group="" data-reveal-on={active ? '' : undefined}
      className={cn('group relative flex h-full cursor-default items-center gap-3 rounded-md border-b border-border pr-2 pl-3 transition-quick', active ? 'bg-overlay-selected' : 'hover:bg-overlay-hover')}>
      {/* ticket 1790: one line: the state mark (nothing at rest), the agent, the title with what it did after it, then the quiet columns. */}
      <span data-all-chats-state className="flex w-4 shrink-0 items-center justify-center" onClick={picked === null ? undefined : (e: MouseEvent) => e.stopPropagation()}>
        {picked !== null ? <Check aria-label={C.select(c.title)} checked={picked} onChange={() => onPick(c)} /> : outside || c.archived ? null : <ChatMark kind={look.glyph} label={stateWord} />}
      </span>
      <span data-all-chats-agent className="flex w-5 shrink-0 items-center justify-center">
        {c.session ? <RowAgentMark session={c.session} /> : c.agent ? <ListAgentMark agent={c.agent} /> : null}
      </span>
      <span data-chat-line className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <span className="flex min-w-0 max-w-2/3 shrink-0 items-center gap-1.5">
          {renaming ? (
            <span onClick={(e: MouseEvent) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <InlineEdit value={c.title} label="Rename chat" className="w-full" onDone={(next) => { setRenaming(false); if (next && c.session) void actions.renameSession(c.session.id, next); }} />
            </span>
          ) : <Truncate text={c.title} className={cn('type-ui font-medium', c.archived ? 'text-muted-foreground' : 'text-foreground')} />}
          {c.pinned ? <Tooltip bare label={C.pinnedGroup}><span data-testid="row-pinned-mark" role="img" aria-label={C.pinnedGroup} className="inline-flex shrink-0 text-foreground"><Pin aria-hidden className="size-icon-status" /></span></Tooltip> : null}
        </span>
        {c.match ? <span data-chat-match className="min-w-0 flex-1 truncate type-meta text-muted-foreground"><Marked text={c.match.text} marks={c.match.marks} /></span>
          : c.note ? <span data-chat-archived className="min-w-0 flex-1 truncate type-meta text-muted-foreground">{c.note}</span>
          : c.summary ? <span data-chat-summary className="min-w-0 flex-1 truncate type-meta text-muted-foreground">{c.summary}</span> : null}
      </span>
      {/* ticket 1711: the project a chat lives in, open as a tab or closed, so the latest chats of every project read at a glance. */}
      {showProject ? <span data-col="project" data-testid="all-chats-project" className="hidden w-36 shrink-0 type-meta text-muted-foreground @xl/list:flex"><Truncate text={c.projectName} /></span> : null}
      {outside ? <Tooltip bare label={C.outsideHint}><span data-col="where" className="hidden shrink-0 items-center gap-1.5 type-meta text-muted-foreground @2xl/list:inline-flex"><SquareArrowOutUpRight aria-hidden className="size-icon-status" />{C.where.outside}</span></Tooltip> : null}
      {c.waiting ? <span data-col="state" className="hidden shrink-0 type-meta text-attn-text @2xl/list:inline">{stateWord}</span> : null}
      <span data-col="last" className="w-12 shrink-0 text-right type-meta tabular-nums text-muted-foreground">{formatAge(now - c.lastAt)}</span>
      <span data-reveal="" className="flex w-32 shrink-0 items-center justify-end gap-0.5 transition-quick" onClick={(e: MouseEvent) => e.stopPropagation()}>
        {c.archived ? <Button size="sm" variant="secondary" data-testid="all-chats-restore" disabled={restoring} aria-label={`${C.restore}: ${c.title}`} onClick={() => onRestore(c)}>{C.restore}</Button> : <>
        {c.session ? (
          <Tooltip label={c.pinned ? C.unpinFromSidebar : C.pinToSidebar}>
            <IconButton label={`${c.pinned ? C.unpinFromSidebar : C.pinToSidebar}: ${c.title}`} size="xs" variant="quiet" data-testid="all-chats-pin" onClick={pin}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
          </Tooltip>
        ) : null}
        <Button size="sm" variant="secondary" data-testid="all-chats-open" aria-label={`${C.open}: ${c.title}`} onClick={() => onOpen(idx)}>{C.open}</Button>
        {c.session ? <ChatRowMenu session={c.session} rename={() => setRenaming(true)} /> : null}
        </>}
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

  const lines = useMemo<ListLine[]>(() => dayLines(list, now), [list, now]);
  const found = activeId === null ? -1 : lines.findIndex((l) => l.t === 'chat' && l.c.id === activeId);
  const active = found >= 0 ? found : Math.max(0, firstChat(lines));
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const select = useCallback((i: number): void => { const l = linesRef.current[i]; if (l?.t === 'chat') setActiveId(l.c.id); }, []);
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
    const line = lines[idx];
    if (!line || line.t !== 'chat') return;
    const c = line.c;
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
  }, [lines, actions, query, store]);
  const move = useCallback((i: number) => { select(i); handle.current?.scrollToIndex(i); }, [select]);
  const hover = select;

  const keys = (e: KeyboardEvent<HTMLElement>, inSearch: boolean) => {
    const n = lines.length;
    if (e.key === 'Escape') {
      if (query) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
      return; // the page's own Esc goes back
    }
    if (n === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(stepChat(lines, active, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); { let i = active; for (let k = 0; k < LISTS.overscanRows; k++) i = stepChat(lines, i, e.key === 'PageDown' ? 1 : -1); e.preventDefault(); move(i); } }
    else if ((e.key === 'Home' || e.key === 'End') && !inSearch) { e.preventDefault(); move(e.key === 'Home' ? firstChat(lines) : stepChat(lines, n, -1)); }
    else if (e.key === 'Enter' && (inSearch || (e.target as HTMLElement).getAttribute('role') === 'listbox')) { e.preventDefault(); open(active); }
  };

  // ticket 1899: Outside, over every folder, is the list of chats saved on this Mac (search in their words, by folder, by tool, Resume); it was a second page under Projects.
  const saved = filter === 'outside' && scopeId === null && !noProject;
  const listId = useId();
  const rowId = (i: number) => `${listId}-${lines[i]?.id ?? i}`;
  const scope = scopeProject ? projectLabel(scopeProject) : noProject ? C.noProjectScope : C.allScope;
  const total = counts.all;
  const hiddenProjects = scopeId === null && !noProject ? archive.filter((e) => e.kind === 'project' && e.group !== 'Chats').length : 0;
  const indexNote = useIndexNote(query.trim().length >= SEARCH.minQueryChars, query);
  const filterWord = C.filters[filter];
  return (
    <section ref={pageEl} aria-label={C.title} data-all-chats-page data-flip-deep="parts" data-testid="all-chats-page" data-wide={wide || undefined}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); back(); } }}
      className="@container flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-8 pb-5">
      <PageHeader testId="all-chats-header" title={C.title} description={<span data-testid="all-chats-summary">{C.scopeLine(scope, total - counts.archived)}{counts.archived > 0 ? ` \u00b7 ${C.archivedScope(counts.archived)}` : ''}</span>}
        actions={<>
        {saved ? null : <SearchField className="min-w-48 max-w-96 flex-1" label={C.search} placeholder={C.search} value={query} onValueChange={setQuery} autoFocus inputRef={searchEl}
          onKeyDown={(e) => keys(e, true)} inputProps={{ 'data-browser-search': '' }}
          listbox={{ expanded: list.length > 0, controls: listId, activeId: list.length > 0 ? rowId(active) : null }} />}
        </>} />
      <div className="flex flex-wrap items-center gap-2" data-testid="all-chats-filters">
        <Tabs label={C.filterLabel} value={filter} onValueChange={(f: AllChatsFilter) => { setFilter(f); setActiveId(null); }}
          items={ALL_CHATS.filters.map((f) => ({ value: f, label: C.filters[f], testId: `all-chats-filter-${f}`, badge: counts[f] }))} />
      </div>
      {saved ? null : index.on === false ? <p data-testid="all-chats-outside-off" className="type-caption text-muted-foreground">{C.outsideOff}</p>
        : outsideOn && (outside.loading && outside.items.length === 0) ? <p role="status" className="type-caption text-muted-foreground">{C.outsideLoading}</p> : null}
      {pickable.length > 0 ? (
        <div className="flex items-center gap-3 px-3" data-testid="all-chats-bulk">
          <label className="flex items-center gap-1.5 type-meta text-muted-foreground"><Check checked={allPicked} aria-label={C.selectAll} onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((c) => c.id)))} />{C.selectAll}</label>
          {chosen.length > 0 ? <Button size="sm" variant="secondary" disabled={restoring} onClick={() => void restore(chosen)}>{C.restoreSelected(chosen.length)}</Button> : null}
        </div>
      ) : null}
      {saved ? <PastChatsTab initialQuery={query} onQueryChange={setQuery} /> : <div className="flex min-h-0 min-w-0 flex-1 gap-5">
      <div ref={listEl} className="@container/list flex min-h-0 min-w-0 flex-1 flex-col">
        <div aria-hidden className="flex h-8 shrink-0 items-center gap-3 pr-2 pl-3 type-caption text-muted-foreground">
          <span className="w-4 shrink-0" /><span className="w-5 shrink-0" />
          <span className="min-w-0 flex-1">{C.columns.chat}</span>
          {scopeId === null && !noProject ? <span className="hidden w-36 shrink-0 @xl/list:block">{C.columns.project}</span> : null}
          <span className="w-12 shrink-0 text-right">{C.columns.last}</span>
          <span className="w-32 shrink-0" />
        </div>
        {list.length === 0 ? (
          <EmptyState variant="page" icon={MessagesSquare} title={search.busy ? SEARCH.copy.searching : picking && archiveData.status === 'loading' ? C.archivedLoading : query.trim() ? C.noMatch(query.trim()) : filter === 'all' ? C.empty : C.filterEmpty(filterWord)}
            description={search.busy ? null : search.failed ? C.searchFailed : query.trim() ? SEARCH.copy.notSearched : filter === 'all' ? C.emptyHint : null}
            action={search.failed && !search.busy ? <Button size="sm" variant="secondary" onClick={search.retry}>{C.reader.retry}</Button> : undefined} />
        ) : (
          <VirtualList handle={handle} items={lines} rowPx={ALL_CHATS.rowPx} id={listId} role="listbox" label={C.title} tabIndex={0}
            activeId={rowId(active)} onKeyDown={(e) => keys(e, false)} className="min-h-0 flex-1 focus-ring-inset outline-none" getKey={(l) => l.id}
            renderRow={(l, idx) => l.t === 'group' ? (
              <div id={rowId(idx)} role="group" aria-label={`${l.title}, ${C.groupCount(l.count)}`} data-work-group={l.id} className="flex h-full items-center gap-2 rounded-md bg-overlay-hover pl-3">
                <Truncate text={l.title} className="type-ui font-medium text-foreground" />
                <span className="shrink-0 type-meta text-muted-foreground">{C.groupCount(l.count)}</span>
              </div>
            ) : <ChatRow c={l.c} idx={idx} domId={rowId(idx)} now={now} active={idx === active} onOpen={open} onHover={hover} showProject={scopeId === null && !noProject} onRestore={restoreOne} restoring={restoring} picked={picking && canPick(l.c) ? picked.has(l.c.id) : null} onPick={pick} />} />
        )}
        <footer className="flex shrink-0 items-center gap-3 px-3 pt-2 type-caption text-muted-foreground">
          <span data-testid="all-chats-showing" className="tabular-nums">{C.showing(list.length, filter === 'all' ? total : counts[filter])}</span>
          {search.failed && list.length > 0 ? <><span role="status">{C.searchFailed}</span><Button size="sm" variant="quiet" onClick={search.retry}>{C.reader.retry}</Button></> : null}
          {search.cut ? <span role="status" data-testid="all-chats-cut">{C.cut(SEARCH.perChatLimit)}</span> : null}
          {indexNote ? <span role="status" data-testid="all-chats-index-note" className="min-w-0 truncate">{indexNote}</span> : null}
          {archiveData.status === 'error' ? <><span role="status">{C.archivedFailed}</span><Button size="sm" variant="quiet" onClick={archiveData.retry}>{C.reader.retry}</Button></> : null}
          {picking && hiddenProjects > 0 ? <Button size="sm" variant="quiet" data-testid="all-chats-archived-projects" onClick={() => actions.openArchivedProjects()}>{C.archivedProjects(hiddenProjects)}</Button> : null}
          {outside.more && filter !== 'pinned' && filter !== 'archived' ? <Button size="sm" variant="quiet" data-testid="all-chats-more" disabled={outside.loading} onClick={outside.loadMore}>{C.moreOutside}</Button> : null}
        </footer>
      </div>
      {wide ? <PreviewPane c={lines[active]?.t === 'chat' ? lines[active]!.c : null} now={now} onOpen={() => open(active)} onRestore={restoreOne} /> : null}
      </div>}
    </section>
  );
}
