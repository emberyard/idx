import { type AgentChoice, ALL_CHATS, CHAT_SECTIONS, LIBRARY, LISTS, NEEDS_YOU, OUTPUTS, type AllChatsFilter, type AllChatsSort, type LibraryDatePreset, CLI_MARK, PROJECTS_PAGE, keysFor, libraryDateSince, RENDERER, SEARCH } from '#config';
import { ChevronDown, FolderInput, History, Archive, ArchiveRestore, ArrowUpRight, CircleAlert, MessagesSquare, Pin, PinOff, SearchX, X } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Message, Session, SessionSearchHit } from '../host/rpc';
import { openPastChat } from '../recall/pastChat';
import { sessionEntry } from '../archive/entries';
import { useArchiveOps } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatAge, formatShortcut, plainWhen } from '../lib/format';
import { useNow } from '../lib/useNow';
import { glyphFor } from '../sidebar/status';
import { ChatMark, RowAgentMark } from '../sidebar/marks';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { archiveMany } from '../store/putAway';
import { useWaitingChats } from '../store/useWaiting';
import { useSettledIds } from '../sidebar/settled';
import { sectionMenuEntry } from '../sidebar/sections';
import { Button, Card, Check, Dialog, DropdownMenu, DialogFooter, EmptyState, IconButton, Row, SearchField, SkeletonList, Tabs, Tooltip, Truncate, VirtualList, type VirtualListHandle, toast } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { ChatRowMenu } from './RowMenus';
import { isTryLane, useTryHideRev } from '../compare/tryHide';
import {
  type AllChatItem, bulkPlan, plainPreview, EMPTY_SELECTION, filterCounts, keepShown, listChats, liveItems, NO_PROJECT, type Selection, selectAll, selectRange, toggleOne, toItem,
} from './allChats';

const C = ALL_CHATS.copy;

/** The last messages of one chat, read for the preview pane only (never written into the store: opening the chat loads it properly). */
function usePreviewMessages(sessionId: string | null, attempt = 0): { state: 'idle' | 'loading' | 'ready' | 'failed'; messages: Message[] } {
  const client = useClient();
  const [got, setGot] = useState<{ id: string | null; state: 'idle' | 'loading' | 'ready' | 'failed'; messages: Message[] }>({ id: null, state: 'idle', messages: [] });
  useEffect(() => {
    if (!sessionId) { setGot({ id: null, state: 'idle', messages: [] }); return; }
    let live = true;
    setGot((g) => (g.id === sessionId && g.state !== 'failed' ? g : { id: sessionId, state: 'loading', messages: [] }));
    // The arrow keys can run through many rows: ask only for the one that stays highlighted.
    const t = setTimeout(() => {
      client.call('session.messages', { sessionId, limit: ALL_CHATS.previewMessages })
        .then((r) => { if (live) setGot({ id: sessionId, state: 'ready', messages: r.messages }); })
        .catch(() => { if (live) setGot({ id: sessionId, state: 'failed', messages: [] }); });
    }, ALL_CHATS.previewDelayMs);
    return () => { live = false; clearTimeout(t); };
  }, [client, sessionId, attempt]);
  return got.id === sessionId ? got : { state: sessionId ? 'loading' : 'idle', messages: [] };
}

const textOf = (m: Message): string => plainPreview(m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'));

/** ticket 1504: how many chats the agents saved on this Mac outside the app (the host's own count; null until it answers, or when that list is off). */
function useSavedChatCount(): number | null {
  const client = useClient();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    client.call('recall.status', {}).then((r) => { if (live) setN(r.enabled && r.chats > 0 ? r.chats : null); }).catch(() => undefined);
    return () => { live = false; };
  }, [client]);
  return n;
}

const DATE_PRESETS: readonly LibraryDatePreset[] = ['any', 'today', '7', '30'];

interface HitSpec {
  query: string;
  projectId: string | null;
  agent: string | null;
  accountId: string | null;
  since: number | undefined;
  hasFiles: boolean;
  needsYou: boolean;
}

/** Chats whose messages match the query, plus every matching line (memory notes and output files included). */
function useMessageHits(spec: HitSpec): { map: ReadonlyMap<string, string>; lines: readonly SessionSearchHit[] } {
  const client = useClient();
  const q = spec.query.trim();
  const key = `${q}\n${spec.projectId ?? ''}\n${spec.agent ?? ''}\n${spec.accountId ?? ''}\n${spec.since ?? ''}\n${spec.hasFiles ? 1 : 0}\n${spec.needsYou ? 1 : 0}`;
  const [hits, setHits] = useState<{ key: string; map: ReadonlyMap<string, string>; lines: readonly SessionSearchHit[] }>({ key: '', map: EMPTY_HITS, lines: EMPTY_LINES });
  useEffect(() => {
    if (q.length < SEARCH.minQueryChars) return;
    let live = true;
    const t = setTimeout(() => {
      const params: { query: string; limit: number; projectId?: string; agent?: string; accountId?: string; since?: number; hasFiles?: boolean; needsYou?: boolean } = { query: q, limit: ALL_CHATS.contentSearchLimit };
      if (spec.projectId && spec.projectId !== NO_PROJECT) params.projectId = spec.projectId;
      if (spec.agent) params.agent = spec.agent;
      if (spec.accountId) params.accountId = spec.accountId;
      if (spec.since !== undefined) params.since = spec.since;
      if (spec.hasFiles) params.hasFiles = true;
      if (spec.needsYou) params.needsYou = true;
      client.call('session.search', params)
        .then((r) => {
          if (!live) return;
          const m = new Map<string, string>();
          for (const h of r) {
            if (h.source === 'memory' || h.source === 'output' || h.past || h.sessionId.startsWith('memory:') || h.sessionId.startsWith('past:') || h.sessionId.startsWith('output:')) continue;
            if (!m.has(h.sessionId)) m.set(h.sessionId, h.snippet);
          }
          setHits({ key, map: m, lines: r });
        })
        .catch(() => undefined);
    }, ALL_CHATS.contentSearchDelayMs);
    return () => { live = false; clearTimeout(t); };
  }, [client, key, q, spec.projectId, spec.agent, spec.accountId, spec.since, spec.hasFiles, spec.needsYou]);
  return hits.key === key ? { map: hits.map, lines: hits.lines } : { map: EMPTY_HITS, lines: EMPTY_LINES };
}
const EMPTY_HITS: ReadonlyMap<string, string> = new Map();
const EMPTY_LINES: readonly SessionSearchHit[] = [];

/** Archived chats come from the host on demand (the store keeps only listed ones). */
function useArchivedItems(on: boolean, waiting: ReadonlySet<string>): AllChatItem[] | null {
  const client = useClient();
  const projects = useIdx((s) => s.projects);
  const profiles = useIdx((s) => s.profiles);
  const rev = useIdx((s) => s.archiveRev);
  useTryHideRev();
  const [rows, setRows] = useState<AllChatItem[] | null>(null);
  useEffect(() => {
    if (!on) { setRows(null); return; }
    let live = true;
    void Promise.all([client.call('session.list', { includeArchived: true }), client.call('project.list', { includeArchived: true })]).then(([all, ps]) => {
      if (!live) return;
      const byId = new Map(ps.map((p) => [p.id, p]));
      setRows(all.flatMap((x) => {
        const p = projects[x.projectId] ?? byId.get(x.projectId);
        return x.archived && x.kind !== 'shell' && p && !isTryLane(x.id) ? [toItem(x, p, waiting, profiles)] : [];
      }));
    }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [on, client, projects, profiles, rev, waiting]);
  return rows === null ? null : rows.filter((r) => !isTryLane(r.id));
}

/** Only the exceptions get a word (Needs you, Working, Failed, Settled, Archived); a quiet chat shows nothing, so the eye lands on what matters. */
const statusWords = (c: AllChatItem): string => (c.archived ? ALL_CHATS.copy.filters.archived : c.waiting ? ALL_CHATS.copy.filters.needsYou
  : c.working || c.session.status === 'error' ? glyphFor(c.session.status, false, c.session.lastError).label : c.settled ? ALL_CHATS.copy.filters.settled : '');

interface RowProps {
  /** What the chat waits on you for (or how it failed): the line a person managing by exception reads first. */
  asks: string | undefined;
  c: AllChatItem; idx: number; domId: string; now: number; active: boolean; picked: boolean; selecting: boolean; hit: string | undefined;
  onPick(idx: number, e: { shiftKey: boolean }): void; onOpen(idx: number, e: { metaKey: boolean }): void; onHover(idx: number): void;
}

/** One chat: box, state, title over project and first message (or the matching line), CLI, age, and Pin, Archive and ⋯ on hover. */
const ChatRow = memo(function ChatRow({ asks, c, idx, domId, now, active, picked, selecting, hit, onPick, onOpen, onHover }: RowProps) {
  const actions = useActions();
  const ops = useArchiveOps();
  const [renaming, setRenaming] = useState(false);
  const g = c.waiting ? { kind: 'approval' as const, label: C.filters.needsYou } : c.working ? { ...glyphFor('working'), kind: 'running' as const } : glyphFor(c.session.status, false, c.session.lastError);
  const second = hit ?? asks ?? c.session.smart?.summary ?? c.session.preview ?? '';
  if (renaming) {
    return (
      <div className="flex h-full items-center px-3">
        <InlineEdit value={c.title} label="Rename chat" className="w-full" onDone={(next) => { setRenaming(false); if (next) void actions.renameSession(c.id, next); }} />
      </div>
    );
  }
  const archive = () => (c.archived ? void ops.restore([sessionEntry(c.session, c.project)]) : actions.archiveSession(c.id));
  return (
    <div id={domId} role="option" aria-selected={picked} data-all-chat={c.id} data-active={active || undefined} data-picked={picked || undefined}
      onMouseEnter={() => onHover(idx)}
      onClick={(e: MouseEvent) => { if (e.shiftKey || e.metaKey || selecting) { e.preventDefault(); onPick(idx, e); return; } onOpen(idx, e); }}
      data-reveal-group="" data-reveal-on={active ? '' : undefined} className={cn('group relative flex h-full cursor-default items-center gap-3 rounded-md border-b border-border pr-2 pl-1 transition-quick',
        picked ? 'bg-accent-surface' : active ? 'bg-overlay-selected' : 'hover:bg-overlay-hover')}>
      <span data-reveal="" data-shown={selecting || picked ? '' : undefined} className="flex shrink-0"
        onClick={(e) => e.stopPropagation()}>
        <Check checked={picked} aria-label={C.selectRow(c.title)} tabIndex={-1} onChange={() => undefined}
          onClick={(e) => { e.stopPropagation(); onPick(idx, e); }} />
      </span>
      <span className="flex size-icon shrink-0 items-center justify-center"><ChatMark kind={g.kind} label={g.label} {...('hollow' in g && g.hollow ? { hollow: true } : {})} /></span>
      {/* The agent's mark sits left of the title as in the sidebar rows: 14 px, 8 px to the title (the row's own gap is 12 px, so the mark pulls 4 px in). */}
      <span data-all-chats-agent className="-mr-1 flex shrink-0 items-center"><RowAgentMark session={c.session} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <Truncate text={c.title} className={cn('type-ui font-medium', c.archived ? 'text-muted-foreground' : 'text-foreground')} />
          {c.pinned ? <Pin aria-label={C.pinnedGroup} className="size-icon-status shrink-0 text-muted-foreground" /> : null}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 type-meta text-muted-foreground">
          {/* ticket 1345: a long project name shares the line (at most half of it) instead of squeezing the preview to a sliver. */}
          <Tooltip bare label={c.projectName}><span className="min-w-0 max-w-[50%] shrink truncate @5xl/list:hidden">{c.projectName}</span></Tooltip>
          {second ? <><span aria-hidden className="shrink-0 @5xl/list:hidden">·</span><span className={cn('min-w-0 truncate', !hit && asks && (c.session.status === 'error' ? 'text-danger' : 'text-attn-text'))} data-chat-second={hit ? 'hit' : asks ? 'asks' : 'preview'}>{hit ? <><span className="text-accent-text">{C.messageHit}: </span>{hit}</> : second}</span></> : null}
        </span>
      </span>
      {/* Wide list: the project gets its own column, so the line under the title is all preview. */}
      <Tooltip bare label={c.projectName}><span className="hidden w-48 shrink-0 truncate type-meta text-muted-foreground @5xl/list:block @7xl/list:w-64">{c.projectName}</span></Tooltip>
      <span className="hidden w-28 shrink-0 truncate type-meta text-muted-foreground @3xl/list:block">{statusWords(c)}</span>
      <span className="w-14 shrink-0 text-right type-meta tabular-nums text-muted-foreground">{formatAge(now - c.lastAt)}</span>
      <span data-reveal="" className="flex shrink-0 items-center gap-0.5 transition-quick" onClick={(e) => e.stopPropagation()}>
        {c.archived ? null : (
          <Tooltip label={c.pinned ? C.unpin(1) : C.pin(1)}>
            <IconButton label={`${c.pinned ? C.unpin(1) : C.pin(1)}: ${c.title}`} size="xs" variant="quiet" onClick={() => void actions.setPinned(c.id, !c.pinned)}>{c.pinned ? <PinOff /> : <Pin />}</IconButton>
          </Tooltip>
        )}
        <Tooltip label={c.archived ? C.restore(1) : C.archive(1)}>
          <IconButton label={`${c.archived ? C.restore(1) : C.archive(1)}: ${c.title}`} size="xs" variant="quiet" onClick={archive}>{c.archived ? <ArchiveRestore /> : <Archive />}</IconButton>
        </Tooltip>
        {c.archived ? null : <ChatRowMenu session={c.session} rename={() => setRenaming(true)} />}
      </span>
    </div>
  );
});

/** The highlighted chat, read without opening it: what it is, its state, its last messages and the quick actions. */
function PreviewPane({ c, asks, now, onOpen }: { c: AllChatItem | null; asks: string | undefined; now: number; onOpen(mode: 'default' | 'newWindow'): void }) {
  const actions = useActions();
  const ops = useArchiveOps();
  const [attempt, setAttempt] = useState(0);
  const { state, messages } = usePreviewMessages(c && !c.archived ? c.id : null, attempt);
  if (!c) return <Card variant="raised" padded={false} aria-label={C.previewTitle} data-all-chats-preview="none" className="flex min-h-0 flex-1 flex-col items-center justify-center border-transparent p-6 text-center type-meta text-muted-foreground">{C.previewNone}</Card>;
  const shown = messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && textOf(m)).slice(-4);
  const date = (ts: number) => plainWhen(ts, now);
  return (
    <Card variant="raised" padded={false} aria-label={C.previewTitle} data-all-chats-preview={c.id} className="flex min-h-0 flex-1 flex-col overflow-hidden border-transparent">
      <div className="flex flex-col gap-2 p-5 pb-3">
        <h2 className="card-title text-pretty text-foreground [overflow-wrap:anywhere]">{c.title}</h2>
        {/* What needs you or how it ended comes first; the facts are one quiet line. */}
        {asks ? <p data-preview-asks className={cn('type-ui', c.session.status === 'error' ? 'text-danger' : 'text-attn-text')}>{asks}</p> : statusWords(c) ? <p className="type-ui text-foreground">{statusWords(c)}</p> : null}
        <p data-preview-facts className="type-meta text-muted-foreground [overflow-wrap:anywhere]">
          {[c.projectName, c.agent ? CLI_MARK.products[c.agent] : '', c.session.model ?? '', `${C.facts.last.toLowerCase()} ${formatAge(now - c.lastAt)}`, `${C.facts.created.toLowerCase()} ${date(c.session.createdAt)}`].filter(Boolean).join(' · ')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {c.archived ? (
            <Button size="sm" onClick={() => void ops.restore([sessionEntry(c.session, c.project)])}><ArchiveRestore aria-hidden />{C.restore(1)}</Button>
          ) : (
            <>
              <Button size="sm" data-testid="all-chats-open" onClick={() => onOpen('default')}>{C.open}</Button>
              <Button size="sm" variant="secondary" onClick={() => onOpen('newWindow')}><ArrowUpRight aria-hidden />{C.openNewWindow}</Button>
              <Button size="sm" variant="quiet" onClick={() => void actions.setPinned(c.id, !c.pinned)}>{c.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}{c.pinned ? C.unpin(1) : C.pin(1)}</Button>
              <Button size="sm" variant="quiet" onClick={() => actions.archiveSession(c.id)}><Archive aria-hidden />{C.archive(1)}</Button>
            </>
          )}
        </div>
      </div>
      <div className="scroll-overlay flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5" aria-live="polite">
        {c.archived ? <p className="type-meta text-muted-foreground">{c.session.preview || C.previewEmpty}</p>
          : state === 'loading' || state === 'idle' ? <SkeletonList rows={3} rowClassName="h-12" label={C.previewLoading} />
            : state === 'failed' ? <EmptyState compact icon={CircleAlert} title={C.previewFailed} action={<Button size="xs" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>{C.tryAgain}</Button>} />
              : shown.length === 0 ? <EmptyState compact icon={MessagesSquare} title={C.previewEmptyTitle} />
                : shown.map((m) => (
                  <div key={m.id} data-preview-message={m.role} className={cn('flex flex-col gap-1', m.role === 'user' && 'items-end')}>
                    <span className="type-caption text-muted-foreground">{m.role === 'user' ? C.you : c.agent ? CLI_MARK.products[c.agent] : C.agent}</span>
                    <p className={cn('line-clamp-6 whitespace-pre-wrap type-ui text-foreground [overflow-wrap:anywhere]', m.role === 'user' && 'ml-8 rounded-2xl bg-muted px-3 py-2')}>{textOf(m)}</p>
                  </div>
                ))}
      </div>
    </Card>
  );
}

/**
 * ticket 1264: All chats, in this window's main area (never a dialog). Every chat in every project: search (title, project, first message, and the
 * message index when it is on), filters (All, Active, Needs you, Pinned, Archived), a project and a CLI filter, three sorts, and select many
 * (box, Shift-click for a range, ⌘A, Space) with Pin, Unpin, Archive and Restore for all of them at once. Chats are never deleted here.
 * Wide windows show the highlighted chat beside the list. Virtualised: thousands of chats scroll at frame rate.
 */
export function AllChatsPage() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const startProject = useIdx((s) => s.chatsFor);
  const opened = useIdx((s) => s.chatsOpened);
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return <AllChatsBody key={`${opened}:${startProject ?? ''}`} startProject={startProject} back={() => actions.openBrowser(null)} />;
}

function AllChatsBody({ startProject, back }: { startProject: string | null; back(): void }) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const profiles = useIdx((s) => s.profiles);
  const waitingList = useWaitingChats();
  // What each waiting chat asks (or how it failed), for the row's second line and the preview.
  const asks = useMemo(() => new Map(waitingList.map((w) => [w.sessionId, w.attention?.summary ?? NEEDS_YOU.cause[w.cause]])), [waitingList]);
  const waitingKey = waitingList.map((w) => w.sessionId).join('\n');
  const waiting = useMemo(() => new Set(waitingKey ? waitingKey.split('\n') : []), [waitingKey]);
  const [query, setQuery] = useState('');
  const startFilter = useIdx((s) => s.chatsStartFilter);
  const [filter, setFilter] = useState<AllChatsFilter>(startFilter ?? 'all');
  const [sort, setSort] = useState<AllChatsSort>('recent');
  const [projectId, setProjectId] = useState<string | null>(startProject && projects[startProject] ? startProject : null);
  const [agent, setAgent] = useState<AgentChoice | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [datePreset, setDatePreset] = useState<LibraryDatePreset>('any');
  const [hasFiles, setHasFiles] = useState(false);
  const since = useMemo(() => libraryDateSince(datePreset, Date.now()), [datePreset]);
  const [sel, setSel] = useState<Selection>(EMPTY_SELECTION);
  const [active, setActive] = useState(0);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const handle = useRef<VirtualListHandle>(null);
  const listEl = useRef<HTMLDivElement>(null);
  const searchEl = useRef<HTMLInputElement>(null);
  const ops = useArchiveOps();
  const pastCount = useSavedChatCount();

  const settled = useSettledIds();
  const hideRev = useTryHideRev();
  const live = useMemo(() => liveItems({ sessions, projects, pendingArchive, profiles }, waiting, settled), [sessions, projects, pendingArchive, profiles, waiting, settled, hideRev]);
  // ticket 1504: always loaded, so the Archived tab's number is counted by the same rule as its list (it used to read a store total that ignored the filters).
  const archived = useArchivedItems(true, waiting);
  const found = useMessageHits({ query, projectId, agent, accountId, since, hasFiles, needsYou: filter === 'needsYou' });
  const hits = found.map;
  const lines = found.lines;
  const pool = filter === 'archived' ? archived ?? [] : live;
  const list = useMemo(() => listChats(pool, { filter, projectId, agent, query, hits }, sort), [pool, filter, projectId, agent, query, hits, sort]);
  const order = useMemo(() => list.map((c) => c.id), [list]);
  const counts = useMemo(() => filterCounts(live, projectId, agent, { query, hits, archivedItems: archived }), [live, projectId, agent, query, hits, archived]);
  // A filter or search change never leaves hidden rows selected.
  useEffect(() => { setSel((s) => keepShown(s, order)); }, [order]);
  useEffect(() => { if (active >= list.length) setActive(Math.max(0, list.length - 1)); }, [list.length, active]);
  const plan = useMemo(() => bulkPlan(list, sel.ids), [list, sel.ids]);
  const selecting = sel.ids.size > 0;
  const current = list[active] ?? null;

  const projectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    let none = false;
    for (const c of live) { if (c.quick) none = true; else seen.set(c.project.id, c.projectName); }
    if (projectId && projectId !== NO_PROJECT && projects[projectId] && !seen.has(projectId)) seen.set(projectId, projects[projectId]!.name);
    return [{ id: '', label: C.anyProject }, ...[...seen].sort((a, b) => a[1].localeCompare(b[1])).map(([id, label]) => ({ id, label })), ...(none ? [{ id: NO_PROJECT, label: C.noProject }] : [])];
  }, [live, projectId, projects]);
  const agentOptions = useMemo(() => {
    const seen = new Set<AgentChoice>();
    for (const c of live) if (c.agent) seen.add(c.agent);
    return [{ id: '', label: C.anyCli }, ...[...seen].sort().map((a) => ({ id: a, label: CLI_MARK.products[a] }))];
  }, [live]);

  const move = useCallback((i: number) => { setActive(i); handle.current?.scrollToIndex(i); }, []);
  const open = useCallback((idx: number, e: { metaKey: boolean }) => {
    const c = list[idx];
    if (!c || c.archived) return;
    if (e.metaKey) void actions.popOut({ kind: 'session', projectId: c.project.id, ref: { sessionId: c.id } });
    else void actions.openChat(c.project.id, c.quick ? undefined : c.id);
  }, [list, actions]);
  const pick = useCallback((idx: number, e: { shiftKey: boolean }) => {
    const id = order[idx];
    if (!id) return;
    setActive(idx);
    setSel((s) => (e.shiftKey ? selectRange(s, order, id) : toggleOne(s, id)));
  }, [order]);
  const hover = useCallback((idx: number) => setActive(idx), []);

  const pinAll = (ids: string[], pinned: boolean) => {
    for (const id of ids) void actions.setPinned(id, pinned);
    toast({ title: pinned ? C.pinnedMany(ids.length) : C.unpinnedMany(ids.length), tone: 'success' });
  };
  const archiveAll = (ids: string[]) => {
    if (ids.length === 1) { actions.archiveSession(ids[0]!); setSel(EMPTY_SELECTION); return; }
    setConfirm(ids);
  };
  const restoreAll = (ids: string[]) => {
    const set = new Set(ids);
    void ops.restore(list.filter((c) => set.has(c.id)).map((c) => sessionEntry(c.session, c.project)));
    setSel(EMPTY_SELECTION);
  };

  const keys = (e: KeyboardEvent<HTMLElement>, inSearch: boolean) => {
    const n = list.length;
    if (e.key === 'Escape') {
      if (selecting) { e.preventDefault(); e.stopPropagation(); setSel(EMPTY_SELECTION); return; }
      if (query) { e.preventDefault(); e.stopPropagation(); setQuery(''); return; }
      return; // the page's own Esc goes back
    }
    if (n === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(n - 1, active + 1) : Math.max(0, active - 1);
      if (e.shiftKey) { const id = order[next]!; setSel((s) => selectRange(s.anchor ? s : { ids: new Set([order[active]!]), anchor: order[active]! }, order, id)); }
      move(next);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault(); move(e.key === 'PageDown' ? Math.min(n - 1, active + LISTS.overscanRows) : Math.max(0, active - LISTS.overscanRows));
    } else if ((e.key === 'Home' || e.key === 'End') && !inSearch) {
      e.preventDefault(); move(e.key === 'Home' ? 0 : n - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault(); open(active, e);
    } else if (e.key === ' ' && !inSearch) {
      e.preventDefault(); pick(active, e);
    } else if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey) && !inSearch) {
      e.preventDefault(); setSel((s) => selectAll(s, order));
    }
  };

  const listId = useId();
  const rowId = (i: number) => `${listId}-${order[i] ?? i}`;
  const filterWord = C.filters[filter];
  const anyNarrowing = query.trim() !== '' || projectId !== null || agent !== null || accountId !== null || datePreset !== 'any' || hasFiles || filter !== 'all';
  const clearAll = () => { setQuery(''); setProjectId(null); setAgent(null); setAccountId(null); setDatePreset('any'); setHasFiles(false); setFilter('all'); searchEl.current?.focus(); };
  const openLine = (h: SessionSearchHit) => {
    if (h.outside) { actions.openImport(h.projectId, { cli: h.outside.cli, nativeId: h.outside.nativeId }); return; }
    if (h.past) { openPastChat(h.past.id, h.past.seq, query.trim()); return; }
    if ((h.source === 'output' || h.outputId) && h.outputId) { actions.openOutputs(h.projectId === LIBRARY.noProject ? null : h.projectId, h.outputId); return; }
    if (h.source === 'memory' || h.memoryId) {
      if (projects[h.projectId]) void actions.openProject(h.projectId);
      else { toast({ title: LIBRARY.copy.memoryMissing }); actions.openSettings('connections'); }
      return;
    }
    void actions.revealMessage({ projectId: h.projectId, sessionId: h.sessionId, messageId: h.messageId, ts: h.ts, term: query.trim() });
  };
  const projectName = projectId === null ? null : projectOptions.find((o) => o.id === projectId)?.label ?? null;
  const scope = [projectName, agent ? CLI_MARK.products[agent] : null].filter(Boolean).join(', ');
  const base = C.summary(counts.all, counts.needsYou, live.filter((c) => c.working && (projectId === null || (projectId === NO_PROJECT ? c.quick : c.project.id === projectId))).length);
  const summary = scope ? C.scopeIn(base, scope) : base;

  return (
    <section aria-label={C.title} data-all-chats-page data-testid="all-chats-page"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); back(); } }}
      className="@container flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-8 pb-5">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <h1 className="page-title text-foreground">{C.title}</h1>
        <p data-testid="all-chats-summary" className="pb-1 type-meta text-muted-foreground">{summary}</p>
        {scope ? <Button size="sm" variant="quiet" data-testid="all-chats-show-all" onClick={clearAll}>{C.showAll}</Button> : null}
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField className="min-w-64 flex-1 basis-80 @5xl:max-w-2xl" label={C.search} placeholder={C.search} value={query} onValueChange={setQuery} autoFocus inputRef={searchEl}
          onKeyDown={(e) => keys(e, true)} inputProps={{ 'data-browser-search': '' }}
          listbox={{ expanded: list.length > 0, controls: listId, activeId: list.length > 0 ? rowId(active) : null }} />
      </div>
      {/* Quiet text controls: the filters are tabs with counts; project, agent and sort are text menus (no boxes inside boxes). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border" data-testid="all-chats-filters">
        {/* ticket 1504: the project filter sits where the eye is, at the left of the tabs, and one click removes it. */}
        {projectName ? (
          <Button size="sm" variant="secondary" data-testid="all-chats-project-chip" aria-label={C.removeFilter(projectName)} onClick={() => setProjectId(null)}>{projectName}<X aria-hidden /></Button>
        ) : null}
        <Tabs variant="underline" idBase="all-chats" label={C.filterLabel} value={filter} onValueChange={(f: AllChatsFilter) => { setFilter(f); setActive(0); }}
          items={ALL_CHATS.filters.map((f) => ({ value: f, label: C.filters[f], testId: `all-chats-filter-${f}`, ...(counts[f] > 0 && f !== 'all' ? { badge: counts[f] } : {}) }))} />
        {/* ticket 1504: chats run in a terminal or another app are one control away, in the row of tabs, with their count when the host has one. */}
        <Tooltip label={C.pastChats}>
          <Button size="sm" variant="secondary" data-testid="all-chats-past" onClick={() => actions.openProjects('past')}><History aria-hidden />{PROJECTS_PAGE.chatFilters.saved}{pastCount ? <span className="tabular-nums text-muted-foreground">{pastCount.toLocaleString('en-US')}</span> : null}</Button>
        </Tooltip>
        <span className="ml-auto flex items-center gap-1 pb-1">
          <TextMenu label={C.projectLabel} testId="all-chats-project" value={projectId ?? ''} options={projectOptions} onPick={(v) => setProjectId(v || null)} />
          <TextMenu label={C.cliLabel} testId="all-chats-cli" value={agent ?? ''} options={agentOptions} onPick={(v) => setAgent((v || null) as AgentChoice | null)} />
          <TextMenu label={C.sortLabel} testId="all-chats-sort" prefix={`${C.sortBy}: `} value={sort} options={ALL_CHATS.sorts.map((v) => ({ id: v, label: C.sorts[v] }))} onPick={(v) => setSort(v as AllChatsSort)} />
          <TextMenu label={LIBRARY.copy.anyAccount} testId="all-chats-account" value={accountId ?? ''} options={[{ id: '', label: LIBRARY.copy.anyAccount }, ...profiles.map((p) => ({ id: p.id, label: p.label }))]} onPick={(v) => setAccountId(v || null)} />
          <TextMenu label={LIBRARY.copy.anyTime} testId="all-chats-date" value={datePreset} options={DATE_PRESETS.map((id) => ({ id, label: LIBRARY.copy.dates[id] }))} onPick={(v) => setDatePreset(v as LibraryDatePreset)} />
          <Button size="sm" variant="quiet" aria-pressed={hasFiles} data-testid="all-chats-files" onClick={() => setHasFiles((v) => !v)}>{LIBRARY.copy.hasFiles}</Button>
          <Button size="sm" variant="quiet" data-testid="all-chats-outputs" onClick={() => actions.openOutputs(projectId && projectId !== NO_PROJECT ? projectId : null)}>{OUTPUTS.copy.command}</Button>
        </span>
      </div>
      {accountId || hasFiles || filter === 'needsYou' ? <p className="type-caption text-muted-foreground">{LIBRARY.copy.filtersPast}</p> : null}
      {/* ticket 1350: lines inside messages show only when there are some; "No matches" here repeated the list's own empty state below. */}
      {query.trim().length >= SEARCH.minQueryChars && lines.length > 0 ? (
        <Card padded={false} data-testid="all-chats-matches" className="max-h-40 shrink-0 overflow-y-auto">
          <p className="px-3 pt-2 type-caption text-muted-foreground">{LIBRARY.copy.matches}</p>
          {(
            <ul>
              {lines.map((h) => (
                <li key={`${h.source ?? 'chat'}:${h.messageId}`}>
                  <Row size="lg" title={h.snippet} description={[h.title, h.before, h.after].filter(Boolean).join(' · ')} onClick={() => openLine(h)} controlProps={{ className: 'rounded-none px-3' }} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
      <div className="flex min-h-0 flex-1 gap-4">
        <div data-reveal-group="" className="group/keys @container/list flex min-h-0 min-w-0 flex-1 flex-col">
          {/* One header line: the box that selects all shown, the count, and (with chats picked) the actions for all of them. Same height either way: nothing jumps. */}
          <div data-testid="all-chats-bar" data-selected={sel.ids.size || undefined}
            className={cn('flex h-10 shrink-0 items-center gap-2 pr-3 pl-1 transition-quick', selecting && 'rounded-md bg-accent-surface')}>
            <Tooltip label={selecting ? C.clearSelection : C.selectAll} keys={ALL_CHATS.keys.selectAll}>
              <Check aria-label={selecting ? C.clearSelection : C.selectAll} checked={selecting && sel.ids.size === order.length && order.length > 0} disabled={order.length === 0}
                onChange={() => setSel((s) => (s.ids.size > 0 ? EMPTY_SELECTION : selectAll(s, order)))} />
            </Tooltip>
            {selecting ? (
              <>
                <span data-testid="all-chats-selected" className="type-ui font-medium text-foreground tabular-nums">{C.selected(sel.ids.size)}</span>
                <span className="ml-2 flex flex-wrap items-center gap-1">
                  {plan.pin.length > 0 ? <Button size="sm" variant="quiet" data-bulk="pin" onClick={() => pinAll(plan.pin, true)}><Pin aria-hidden />{C.pin(plan.pin.length)}</Button> : null}
                  {plan.unpin.length > 0 ? <Button size="sm" variant="quiet" data-bulk="unpin" onClick={() => pinAll(plan.unpin, false)}><PinOff aria-hidden />{C.unpin(plan.unpin.length)}</Button> : null}
                  {plan.archive.length > 0 ? <Button size="sm" variant="quiet" data-bulk="archive" onClick={() => archiveAll(plan.archive)}><Archive aria-hidden />{C.archive(plan.archive.length)}</Button> : null}
                  {plan.pin.length + plan.unpin.length > 0 ? <BulkSectionMenu ids={[...plan.pin, ...plan.unpin]} onDone={() => setSel(EMPTY_SELECTION)} /> : null}
                  {plan.restore.length > 0 ? <Button size="sm" variant="quiet" data-bulk="restore" onClick={() => restoreAll(plan.restore)}><ArchiveRestore aria-hidden />{C.restore(plan.restore.length)}</Button> : null}
                </span>
                <Tooltip label={C.clearSelection} keys="escape">
                  <IconButton className="ml-auto" label={C.clearSelection} size="sm" variant="quiet" onClick={() => setSel(EMPTY_SELECTION)}><X /></IconButton>
                </Tooltip>
              </>
            ) : (
              <span className="type-meta tabular-nums text-muted-foreground" aria-live="polite">{list.length === 1 ? '1 chat' : `${list.length.toLocaleString('en-US')} chats`}{filter !== 'all' ? ` · ${filterWord}` : ''}</span>
            )}
          </div>
          {list.length === 0 ? (
            filter === 'archived' && archived === null ? <p role="status" className="p-6 type-meta text-muted-foreground">{C.loadingArchived}</p> : (
              <EmptyState variant="page" icon={query.trim() ? SearchX : MessagesSquare}
                title={query.trim() ? C.noMatch(query.trim()) : scope ? C.emptyIn(filter === 'all' ? null : filterWord, scope) : anyNarrowing ? C.emptyFilter(filterWord) : C.empty}
                description={query.trim() ? SEARCH.copy.notSearched : anyNarrowing ? null : C.emptyHint}
                {...(anyNarrowing ? { action: <Button size="sm" variant="secondary" onClick={clearAll}>{C.clearFilters}</Button> } : {})} />
            )
          ) : (
            <div ref={listEl} className="flex min-h-0 flex-1 flex-col">
              <VirtualList handle={handle} items={list} rowPx={ALL_CHATS.rowPx} id={listId} role="listbox" label={C.title} multiselectable tabIndex={0}
                activeId={rowId(active)} onKeyDown={(e) => keys(e, false)} className="min-h-0 flex-1 p-1 focus-ring-inset outline-none" getKey={(c) => c.id}
                renderRow={(c, idx) => (
                  <ChatRow asks={asks.get(c.id)} c={c} idx={idx} domId={rowId(idx)} now={now} active={idx === active} picked={sel.ids.has(c.id)} selecting={selecting} hit={query.trim() ? hits.get(c.id) : undefined}
                    onPick={pick} onOpen={open} onHover={hover} />
                )} />
            </div>
          )}
          {/* The key hints show while the list has the keyboard (Tab into it), not as a permanent strip. */}
          <footer data-reveal-in="" className="shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-2 pt-2 type-caption text-muted-foreground">
            <span>↑↓ {C.keysHint.move}</span><span>↵ {C.keysHint.open}</span><span>{formatShortcut(keysFor('palette.openNewWindow'))} {C.openNewWindow}</span><span>Space {C.keysHint.select}</span>
            <span>⇧ click {C.keysHint.range}</span><span>{formatShortcut(ALL_CHATS.keys.selectAll)} {C.keysHint.all}</span><span>Esc {C.keysHint.clear}</span>
            {keysFor('chats.go') ? <span className="ml-auto">{formatShortcut(keysFor('chats.go')!)} {C.title}</span> : null}
          </footer>
        </div>
        {/* ticket 1504: with nothing in the list there is nothing to preview, so no empty box. */}
        {list.length > 0 ? (
          <div className="hidden min-h-0 w-96 shrink-0 @6xl:flex @6xl:flex-col @7xl:w-lg">
            <PreviewPane c={current} asks={current ? asks.get(current.id) : undefined} now={now} onOpen={(mode) => open(active, { metaKey: mode === 'newWindow' })} />
          </div>
        ) : null}
      </div>
      {confirm ? (
        <BulkArchiveConfirm ids={confirm} working={plan.workingLeft} onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const ids = confirm;
            setConfirm(null);
            // Re-check at the click: a chat that started working since is left alone.
            const ok = ids.filter((id) => store0(sessions, id));
            void archiveMany(client, ok, C.archivedMany(ok.length)).then((done) => { if (done.length > 0) store.setState((st) => ({ archiveRev: st.archiveRev + 1 })); });
            setSel(EMPTY_SELECTION);
          }} />
      ) : null}
    </section>
  );
}

/** ticket 1264 (part 2): the picked chats into a section the person made (or a new one), from the bulk bar. */
function BulkSectionMenu({ ids, onDone }: { ids: string[]; onDone(): void }) {
  const [open, setOpen] = useState(false);
  const entry = open ? sectionMenuEntry(ids, onDone) : null;
  return (
    <DropdownMenu label={CHAT_SECTIONS.copy.moveTo} open={open} onOpenChange={setOpen} entries={entry?.submenu ?? []}
      trigger={(p) => <Button {...p} size="sm" variant="quiet" data-bulk="section"><FolderInput aria-hidden />{CHAT_SECTIONS.copy.moveTo}</Button>} />
  );
}

/** A quiet text menu (no field box): the current choice as text with a chevron, the choices ticked in a menu. */
function TextMenu({ label, value, options, onPick, prefix = '', testId }: { label: string; value: string; options: readonly { id: string; label: string }[]; onPick(id: string): void; prefix?: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const shown = options.find((o) => o.id === value)?.label ?? options[0]?.label ?? '';
  return (
    <DropdownMenu label={label} align="end" open={open} onOpenChange={setOpen}
      entries={open ? options.map((o) => ({ kind: 'item' as const, id: o.id || 'any', label: o.label, checked: o.id === value, onSelect: () => onPick(o.id) })) : []}
      trigger={(p) => <Button {...p} size="sm" variant="quiet" data-testid={testId} aria-label={`${label}: ${shown}`}>{prefix}{shown}<ChevronDown aria-hidden /></Button>} />
  );
}

const store0 = (sessions: Readonly<Record<string, Session>>, id: string): boolean => sessions[id]?.status !== 'working' && sessions[id]?.archived !== true;

/** Many chats at once: one confirm with the count and what happens (nothing is deleted), then one notice with Undo for all of them. */
function BulkArchiveConfirm({ ids, working, onCancel, onConfirm }: { ids: string[]; working: number; onCancel(): void; onConfirm(): void }) {
  const go = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }} initialFocusRef={go} title={C.confirmArchiveTitle(ids.length)} description={C.confirmArchiveBody(working)}>
      <DialogFooter data-bulk-archive-confirm data-count={ids.length}>
        <Button variant="secondary" onClick={onCancel}>{C.cancel}</Button>
        <Button ref={go} onClick={onConfirm}>{C.confirmArchiveGo(ids.length)}</Button>
      </DialogFooter>
    </Dialog>
  );
}
