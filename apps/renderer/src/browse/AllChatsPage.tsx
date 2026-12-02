import { ALL_CHATS, ATTENTION_STATE, LISTS, RECALL, RENDERER, SEARCH, type AllChatsFilter } from '#config';
import { MessagesSquare, Pin, PinOff, SquareArrowOutUpRight } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RecallHit } from '../host/rpc';
import { openPastChat } from '../recall/pastChat';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { ChatMark, RowAgentMark } from '../sidebar/marks';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useChatAttention } from '../store/attention';
import { loadAllSessions } from '../store/hydrate';
import { useWaitingChats } from '../store/useWaiting';
import { Button, EmptyState, IconButton, SearchField, Tabs, Tooltip, Truncate, VirtualList, type VirtualListHandle } from '../ui';
import { CliMark } from '../ui/CliMark';
import { useTryHideRev } from '../compare/tryHide';
import { projectLabel } from '../store/selectors';
import { ChatRowMenu } from './RowMenus';
import { type AllChatItem, filterCounts, liveItems, listChats, toOutsideItem } from './allChats';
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

interface RowProps { c: AllChatItem; idx: number; domId: string; now: number; active: boolean; onOpen(idx: number): void; onHover(idx: number): void }

/** One chat: agent mark, title over the one line of what it did, where it started, its state, the time, and Pin to sidebar / Open on hover or keyboard focus. */
const ChatRow = memo(function ChatRow({ c, idx, domId, now, active, onOpen, onHover }: RowProps) {
  const actions = useActions();
  const outside = c.kind === 'outside';
  // The state is the one attention state of an app chat (ATTENTION_STATE words); an outside chat has none the app could know.
  const att = useChatAttention(c.session?.id ?? '');
  const stateWord = outside ? '' : ATTENTION_STATE.states[att.state].word;
  const g = c.waiting ? { kind: 'approval' as const, label: ATTENTION_STATE.states.needs_you.word } : c.working ? { ...glyphFor('working'), kind: 'running' as const } : null;
  const pin = () => void actions.setPinned(c.id, !c.pinned);
  return (
    <div id={domId} role="option" aria-selected={active} data-all-chat={c.id} data-kind={c.kind} data-active={active || undefined}
      onMouseEnter={() => onHover(idx)} onClick={() => onOpen(idx)}
      data-reveal-group="" data-reveal-on={active ? '' : undefined}
      className={cn('group relative flex h-full cursor-default items-center gap-3 rounded-md border-b border-border pr-2 pl-3 transition-quick', active ? 'bg-overlay-selected' : 'hover:bg-overlay-hover')}>
      <span data-all-chats-agent className="flex w-5 shrink-0 items-center justify-center">
        {c.session ? <RowAgentMark session={c.session} /> : c.agent ? <CliMark agent={c.agent} always /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={c.title} className="type-ui font-medium text-foreground" />
          {c.pinned ? <Pin aria-label={C.pinnedGroup} className="size-icon-status shrink-0 text-muted-foreground" /> : null}
        </span>
        {c.summary ? <span data-chat-summary className="min-w-0 truncate type-meta text-muted-foreground">{c.summary}</span> : null}
      </span>
      <span data-col="where" className="hidden w-40 shrink-0 items-center gap-1.5 truncate type-meta text-muted-foreground @3xl/list:flex">
        {outside ? <Tooltip bare label={C.outsideHint} className="flex min-w-0"><span className="inline-flex items-center gap-1.5"><SquareArrowOutUpRight aria-hidden className="size-icon-status" />{C.where.outside}</span></Tooltip> : C.where.app}
      </span>
      <span data-col="state" className="hidden w-28 shrink-0 items-center gap-1.5 truncate type-meta @2xl/list:flex">
        {g ? <ChatMark kind={g.kind} label={g.label} /> : null}
        <span className={cn(c.waiting ? 'text-attn-text' : 'text-muted-foreground')}>{stateWord}</span>
      </span>
      <span data-col="last" className="w-16 shrink-0 text-right type-meta tabular-nums text-muted-foreground">{formatAge(now - c.lastAt)}</span>
      <span data-reveal="" className="flex w-[8.5rem] shrink-0 items-center justify-end gap-0.5 transition-quick" onClick={(e: MouseEvent) => e.stopPropagation()}>
        {c.session ? (
          <Tooltip label={c.pinned ? C.unpinFromSidebar : C.pinToSidebar}>
            <IconButton label={`${c.pinned ? C.unpinFromSidebar : C.pinToSidebar}: ${c.title}`} size="xs" variant="quiet" data-testid="all-chats-pin" onClick={pin}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
          </Tooltip>
        ) : null}
        <Button size="xs" variant="secondary" data-testid="all-chats-open" aria-label={`${C.open}: ${c.title}`} onClick={() => onOpen(idx)}>{C.open}</Button>
        {c.session ? <ChatRowMenu session={c.session} rename={() => undefined} /> : null}
      </span>
    </div>
  );
});

/**
 * ticket 1580: All chats, in this window's main area (never a dialog; the sidebar stays). One chat per row, newest first: the app's own chats and the
 * ones started outside the app, marked and never in the sidebar. A search over titles and the one line of what the chat did; filters All, In the app,
 * Outside, Needs you and Pinned with their counts. Open and Pin to sidebar show on hover and on keyboard focus. Virtualised: a project can hold 250 rows.
 */
export function AllChatsPage() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const startProject = useIdx((s) => s.chatsFor);
  const opened = useIdx((s) => s.chatsOpened);
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return <AllChatsBody key={`${opened}:${startProject ?? ''}`} projectId={startProject} back={() => actions.openBrowser(null)} />;
}

function AllChatsBody({ projectId, back }: { projectId: string | null; back(): void }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const profiles = useIdx((s) => s.profiles);
  const waitingList = useWaitingChats();
  const waitingKey = waitingList.map((w) => w.sessionId).join('\n');
  const waiting = useMemo(() => new Set(waitingKey ? waitingKey.split('\n') : []), [waitingKey]);
  const [query, setQuery] = useState('');
  const startFilter = useIdx((s) => s.chatsStartFilter);
  const [filter, setFilter] = useState<AllChatsFilter>(startFilter ?? 'all');
  const [active, setActive] = useState(0);
  const handle = useRef<VirtualListHandle>(null);
  const searchEl = useRef<HTMLInputElement>(null);
  const hideRev = useTryHideRev();
  const scopeProject = projectId !== null ? projects[projectId] ?? null : null;
  const scopeId = scopeProject ? projectId : null;
  const path = scopeProject?.path ?? null;

  const index = useOutsideIndexLoaded();
  const outsideOn = index.on === true;
  const outside = useOutsideChats(scopeId === null ? null : path, outsideOn && (scopeId === null || path !== null));
  const live = useMemo(() => liveItems({ sessions, projects, pendingArchive, profiles }, waiting, scopeId), [sessions, projects, pendingArchive, profiles, waiting, scopeId, hideRev]);
  const all = useMemo(() => [...live, ...outside.items], [live, outside.items]);
  const list = useMemo(() => listChats(all, { filter, query }), [all, filter, query]);
  const outsideTotal = outsideOn ? outsideCount(index, scopeId === null ? null : path, live.map((c) => c.session!)) : null;
  const counts = useMemo(() => filterCounts(all, query, outsideTotal), [all, query, outsideTotal]);
  useEffect(() => { if (active >= list.length) setActive(Math.max(0, list.length - 1)); }, [list.length, active]);

  const open = useCallback((idx: number) => {
    const c = list[idx];
    if (!c) return;
    if (c.hit) { openPastChat(c.hit.id, c.hit.seq, ''); return; }
    if (c.project) void actions.openChat(c.project.id, c.quick ? undefined : c.id);
  }, [list, actions]);
  const move = useCallback((i: number) => { setActive(i); handle.current?.scrollToIndex(i); }, []);
  const hover = useCallback((idx: number) => setActive(idx), []);

  const keys = (e: KeyboardEvent<HTMLElement>, inSearch: boolean) => {
    const n = list.length;
    if (e.key === 'Escape') {
      if (query) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
      return; // the page's own Esc goes back
    }
    if (n === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? Math.min(n - 1, active + 1) : Math.max(0, active - 1)); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); move(e.key === 'PageDown' ? Math.min(n - 1, active + LISTS.overscanRows) : Math.max(0, active - LISTS.overscanRows)); }
    else if ((e.key === 'Home' || e.key === 'End') && !inSearch) { e.preventDefault(); move(e.key === 'Home' ? 0 : n - 1); }
    else if (e.key === 'Enter' && (inSearch || (e.target as HTMLElement).getAttribute('role') === 'listbox')) { e.preventDefault(); open(active); }
  };

  const listId = useId();
  const rowId = (i: number) => `${listId}-${list[i]?.id ?? i}`;
  const scope = scopeProject ? projectLabel(scopeProject) : C.allScope;
  const total = counts.all;
  const filterWord = C.filters[filter];
  return (
    <section aria-label={C.title} data-all-chats-page data-testid="all-chats-page"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); back(); } }}
      className="@container flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-8 pb-5">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="page-title text-foreground">{C.title}</h1>
          <p data-testid="all-chats-summary" className="type-meta text-muted-foreground">{C.scopeLine(scope, total)}</p>
        </div>
        <SearchField className="min-w-64 basis-96" label={C.search} placeholder={C.search} value={query} onValueChange={setQuery} autoFocus inputRef={searchEl}
          onKeyDown={(e) => keys(e, true)} inputProps={{ 'data-browser-search': '' }}
          listbox={{ expanded: list.length > 0, controls: listId, activeId: list.length > 0 ? rowId(active) : null }} />
      </header>
      <div className="flex flex-wrap items-center gap-2" data-testid="all-chats-filters">
        <Tabs idBase="all-chats" label={C.filterLabel} value={filter} onValueChange={(f: AllChatsFilter) => { setFilter(f); setActive(0); }}
          items={ALL_CHATS.filters.map((f) => ({ value: f, label: C.filters[f], testId: `all-chats-filter-${f}`, badge: counts[f] }))} />
      </div>
      {index.on === false ? <p data-testid="all-chats-outside-off" className="type-caption text-muted-foreground">{C.outsideOff}</p>
        : outsideOn && (outside.loading && outside.items.length === 0) ? <p role="status" className="type-caption text-muted-foreground">{C.outsideLoading}</p> : null}
      <div className="@container/list flex min-h-0 min-w-0 flex-1 flex-col">
        <div aria-hidden className="flex h-8 shrink-0 items-center gap-3 pr-2 pl-3 type-caption text-muted-foreground">
          <span className="w-5 shrink-0" />
          <span className="min-w-0 flex-1">{C.columns.chat}</span>
          <span className="hidden w-40 shrink-0 @3xl/list:block">{C.columns.where}</span>
          <span className="hidden w-28 shrink-0 @2xl/list:block">{C.columns.state}</span>
          <span className="w-16 shrink-0 text-right">{C.columns.last}</span>
          <span className="w-[8.5rem] shrink-0" />
        </div>
        {list.length === 0 ? (
          <EmptyState variant="page" icon={MessagesSquare} title={query.trim() ? C.noMatch(query.trim()) : filter === 'all' ? C.empty : C.filterEmpty(filterWord)}
            description={query.trim() ? SEARCH.copy.notSearched : filter === 'all' ? C.emptyHint : null} />
        ) : (
          <VirtualList handle={handle} items={list} rowPx={ALL_CHATS.rowPx} id={listId} role="listbox" label={C.title} tabIndex={0}
            activeId={rowId(active)} onKeyDown={(e) => keys(e, false)} className="min-h-0 flex-1 focus-ring-inset outline-none" getKey={(c) => c.id}
            renderRow={(c, idx) => <ChatRow c={c} idx={idx} domId={rowId(idx)} now={now} active={idx === active} onOpen={open} onHover={hover} />} />
        )}
        <footer className="flex shrink-0 items-center gap-3 px-3 pt-2 type-caption text-muted-foreground">
          <span data-testid="all-chats-showing" className="tabular-nums">{C.showing(list.length, filter === 'all' ? total : counts[filter])}</span>
          {outside.more && filter !== 'app' && filter !== 'needsYou' && filter !== 'pinned' ? <Button size="xs" variant="quiet" data-testid="all-chats-more" disabled={outside.loading} onClick={outside.loadMore}>{C.moreOutside}</Button> : null}
        </footer>
      </div>
    </section>
  );
}
