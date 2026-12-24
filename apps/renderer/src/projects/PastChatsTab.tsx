import { RECALL, RECALL_CLI_NAMES, RECALL_CLIS, type RecallCliId } from '#config';
import { ChevronDown, ChevronLeft, Copy, Folder, FolderPlus, History, Search } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RecallFolder, RecallHit, RecallStatus } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { shortPath } from '../browse/Browser';
import { continueHere, foldRepeats, folderName, openPastChat, projectsByFolder, resumePlan, whenText, whereText } from '../recall/pastChat';
import { tuned } from '../theme/prefs';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { isListedProject, projectLabel } from '../store/selectors';
import { Badge, Button, DropdownMenu, EmptyState, IconButton, SearchField, Segmented, SkeletonList, Switch, toast, Tooltip, Truncate, type MenuEntry, VirtualList } from '../ui';
import { CliMark } from '../ui/CliMark';
import { MoreIcon } from '../ui/icons';

const P = RECALL.page;
type CliFilter = 'all' | RecallCliId;
type Item = { kind: 'hit'; hit: RecallHit } | { kind: 'more' };

/** A CLI mark: the shared one where it has one; Codex (no driver here) gets the same box with its own two letters. */
function PastCliMark({ cli }: { cli: RecallCliId }) {
  if (cli === 'codex') {
    return <Tooltip bare label={RECALL_CLI_NAMES.codex}><span data-cli-mark="codex" role="img" aria-label={RECALL_CLI_NAMES.codex} className="inline-flex h-badge shrink-0 select-none items-center rounded-sm border border-border px-1 text-xs font-medium text-muted-foreground">{P.codexMark}</span></Tooltip>;
  }
  return <CliMark agent={cli} always size="sm" surface="panel" />;
}

/** Asks for the next page when its row scrolls into the window (the list only renders rows near the viewport). */
function MoreRow({ onVisible }: { onVisible(): void }) {
  useEffect(() => { onVisible(); }, [onVisible]);
  return <p role="status" className="flex h-full items-center px-3 text-xs text-muted-foreground">{P.loadingMore}</p>;
}

function Row({ hit, now, projects, projectByFolder, onResume, onRead, inFolder = false, folderMissing = false }: {
  hit: RecallHit; now: number; projects: Readonly<Record<string, { id: string; name: string; path: string }>>; projectByFolder: ReadonlyMap<string, string>;
  onResume(hit: RecallHit): void; onRead(hit: RecallHit): void;
  /** ticket 1405: under its folder's header the second line is the opening message (the folder is already said above). */
  inFolder?: boolean;
  /** ticket 1555: the folder is gone from the disk: Resume is dimmed with the reason, Read still works. */
  folderMissing?: boolean;
}) {
  const plan = resumePlan(hit, projectByFolder);
  const projectId = projectByFolder.get(hit.folder.replace(/\/+$/, ''));
  const where = inFolder ? (hit.snippet && hit.snippet !== hit.title ? hit.snippet : '') : whereText(projectId && projects[projectId] ? projects[projectId]!.name : undefined, hit.folder, shortPath);
  const cliName = RECALL_CLI_NAMES[hit.cli];
  const copy = P.resumeCommand[hit.cli];
  const menu: MenuEntry[] = copy ? [{ kind: 'item', id: 'copy-resume', label: P.copyResume, icon: Copy,
    onSelect: () => { void navigator.clipboard?.writeText(`${hit.folder ? `cd ${JSON.stringify(hit.folder)} && ` : ''}${copy(hit.nativeId)}`).then(() => toast({ title: P.copiedResume }), () => undefined); } }] : [];
  return (
    <div role="listitem" data-testid="past-chat-row" data-past-chat={hit.id} data-cli={hit.cli} data-held={hit.held ? '' : undefined} className="group flex h-full items-center gap-3 rounded-md px-3 text-sm transition-quick state-fill">
      <PastCliMark cli={hit.cli} />
      <span className="flex min-w-0 flex-1 flex-col justify-center">
        <Truncate text={hit.title || RECALL.copy.untitled} className="font-medium text-foreground" />
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {where ? <Truncate text={where} full={inFolder ? undefined : hit.folder || undefined} className="min-w-0" /> : null}
          {hit.agent ? <span>{RECALL.copy.agentTag}</span> : null}
          {hit.account ? <span data-testid="past-chat-account" className="shrink-0">{hit.account}</span> : null}
        </span>
      </span>
      <span className="hidden w-52 shrink-0 text-xs tabular-nums text-muted-foreground @xl:block" data-testid="past-chat-when">{whenText(hit, now, formatAge)}</span>
      {hit.held ? <span className="flex shrink-0 justify-start"><Badge tone="neutral">{P.inIdx}</Badge></span> : null}
      <div className="flex shrink-0 items-center justify-end gap-1">
        {plan.kind === 'read-only' ? (
          <Tooltip label={plan.why ?? P.readOnlyWhy(cliName)}>
            <span data-testid="past-chat-readonly" className="px-1 text-xs text-muted-foreground">{P.readOnly}</span>
          </Tooltip>
        ) : plan.kind === 'none' ? null : (() => {
          const adds = plan.kind === 'add-and-import';
          const gone = adds && folderMissing;
          const label = plan.kind === 'open-held' ? P.open : P.resume;
          const btn = (
            <Button size="sm" variant={plan.kind === 'open-held' ? 'secondary' : 'primary'} data-testid="past-chat-resume" data-plan={plan.kind} disabled={gone} onClick={() => onResume(hit)}
              aria-label={`${label}: ${hit.title}`}>{label}</Button>
          );
          // ticket 1555: one name for the one action; the tooltip says which folder a click adds (or why it cannot).
          return adds ? <Tooltip label={gone ? P.folderMissingWhy(plan.folder) : P.resumeAddsFolder(plan.folder)}><span className="inline-flex">{btn}</span></Tooltip> : btn;
        })()}
        <Button size="sm" variant="ghost" data-testid="past-chat-read" aria-label={`${P.read}: ${hit.title}`} onClick={() => onRead(hit)}>{P.read}</Button>
        {menu.length > 0 ? (
          <DropdownMenu label={P.more} align="end" entries={menu} trigger={(p) => <IconButton {...p} label={`${P.more}: ${hit.title}`} size="sm" variant="quiet"><MoreIcon /></IconButton>} />
        ) : <span aria-hidden className="size-control-sm shrink-0" />}
      </div>
    </div>
  );
}

/** ticket 1555: the count of chats folded behind a row; a click lists them (the rows are already in hand, nothing is asked of the host). */
function Repeats({ rest, render }: { rest: RecallHit[]; render(hit: RecallHit): ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="past-repeats" data-count={rest.length} className="pl-8">
      <Button size="xs" variant="quiet" data-testid="past-repeats-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronDown aria-hidden className={cn('transition-quick', open ? '' : '-rotate-90')} />{open ? P.sameFirstHide : P.sameFirst(rest.length)}
      </Button>
      {open ? <div role="list">{rest.map((h) => <div key={h.id} className="py-1">{render(h)}</div>)}</div> : null}
    </div>
  );
}

type View = 'folder' | 'newest';
const readView = (): View => { try { return localStorage.getItem(P.viewKey) === 'newest' ? 'newest' : 'folder'; } catch { return 'folder'; } };

/**
 * ticket 1405: one folder of the By folder view: its name and path, the project it is (or Add as project, the ordinary `project.create`), how many
 * chats each tool saved there, and its newest chats with the same Resume / Read as the list. "Show all" narrows the list to this folder.
 */
function FolderGroup({ group, now, projects, projectByFolder, onResume, onRead, onShowAll, onAdd }: {
  group: RecallFolder; now: number; projects: Readonly<Record<string, { id: string; name: string; path: string }>>; projectByFolder: ReadonlyMap<string, string>;
  onResume(hit: RecallHit): void; onRead(hit: RecallHit): void; onShowAll(group: RecallFolder): void; onAdd(folder: string): void;
}) {
  const projectId = group.folder ? projectByFolder.get(group.folder.replace(/\/+$/, '')) : undefined;
  const project = projectId ? projects[projectId] : undefined;
  const name = project?.name ?? (group.folder ? folderName(group.folder) : P.folderNone);
  return (
    <section data-testid="past-folder" data-folder={group.folder} aria-label={name} className="flex flex-col border-b border-border pb-2 last:border-b-0">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-1 pt-3">
        <Folder aria-hidden className="size-icon-status shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 basis-64 flex-col">
          <Truncate text={name} className="font-medium text-foreground" />
          {group.folder ? <Truncate text={shortPath(group.folder)} full={group.folder} className="min-w-0 text-xs text-muted-foreground" /> : null}
        </span>
        <span className="flex shrink-0 items-center gap-1" aria-hidden>{group.clis.map((c) => <PastCliMark key={c} cli={c} />)}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="past-folder-count">{P.chatCount(group.count)}</span>
        {project ? <Badge tone="neutral" data-testid="past-folder-project">{P.isProject}</Badge> : null}
        {group.count > group.chats.length ? (
          <Button size="xs" variant="quiet" data-testid="past-folder-all" onClick={() => onShowAll(group)}>{P.showAll(group.count)}</Button>
        ) : null}
        {!project && group.folder && !group.missing ? (
          <DropdownMenu label={P.folderMenu} align="end" entries={[{ kind: 'item', id: 'add-project', label: P.addAsProject, icon: FolderPlus, onSelect: () => onAdd(group.folder) } as MenuEntry]}
            trigger={(p) => <IconButton {...p} label={`${P.folderMenu}: ${name}`} size="sm" variant="quiet" data-testid="past-folder-menu"><MoreIcon /></IconButton>} />
        ) : null}
      </header>
      <div role="list" aria-label={name} className="flex flex-col px-1">
        {foldRepeats(group.chats).map(({ head, rest }) => (
          <div key={head.id} className="py-1">
            <Row hit={head} now={now} projects={projects} projectByFolder={projectByFolder} onResume={onResume} onRead={onRead} inFolder folderMissing={group.missing === true} />
            {rest.length > 0 ? (
              <Repeats rest={rest} render={(hit) => <Row hit={hit} now={now} projects={projects} projectByFolder={projectByFolder} onResume={onResume} onRead={onRead} inFolder folderMissing={group.missing === true} />} />
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * ticket 1165 (wave 4): Past chats, every chat the CLIs saved on this Mac, newest first (`recall.recent`; with words in the box, `recall.search`). Reading
 * never changes a CLI's files. Resume follows the reader's rules: a chat held here opens, a Claude/Gemini/Grok/Cursor chat in a project is imported there,
 * one in a folder that is not a project adds the folder first, and a Codex chat is read-only (said on its row; there is no Resume).
 */
export function PastChatsTab({ initialQuery = '', onQueryChange }: { initialQuery?: string; onQueryChange?(words: string): void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const projects = useIdx((s) => s.projects);
  const now = useNow(RECALL.page.clockMs);
  const [status, setStatus] = useState<RecallStatus | null>(null);
  const [query, setQuery] = useState(initialQuery.trim());
  const [typed, setTyped] = useState(initialQuery);
  const [cli, setCli] = useState<CliFilter>('all');
  const [folder, setFolder] = useState<{ path: string; name: string; exact?: boolean } | null>(null);
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(P.viewKey, v); } catch { /* private mode */ } };
  const [groups, setGroups] = useState<RecallFolder[]>([]);
  const [groupsDone, setGroupsDone] = useState(false);
  const [ownOnly, setOwnOnly] = useState(true);
  const [rows, setRows] = useState<RecallHit[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [done, setDone] = useState(false);
  const loading = useRef(false);
  const gen = useRef(0);
  const listed = useMemo(() => Object.values(projects).filter(isListedProject), [projects]);
  const byFolder = useMemo(() => projectsByFolder(projects), [projects]);

  useEffect(() => { const t = setTimeout(() => setQuery(typed.trim()), P.debounceMs); return () => clearTimeout(t); }, [typed]);
  // The words are the page's: they stay when the tab changes or the page is left.
  useEffect(() => { onQueryChange?.(typed); }, [typed, onQueryChange]);

  const refreshStatus = useCallback(() => client.call('recall.status', {}).then(setStatus, () => undefined), [client]);
  useEffect(() => { void refreshStatus(); }, [refreshStatus]);
  const state = status?.state;
  useEffect(() => {
    if (state !== 'building') return;
    const t = setInterval(() => { void refreshStatus(); }, P.statusPollMs);
    return () => clearInterval(t);
  }, [state, refreshStatus]);

  const filters = useMemo(() => ({ ...(cli !== 'all' ? { cli } : {}), ...(folder ? { folder: folder.path } : {}), ...(ownOnly ? { ownOnly: true } : {}) }), [cli, folder, ownOnly]);
  // ticket 1405: By folder shows folders when there are no words and no folder chosen; words or a folder show the one list.
  const grouped = view === 'folder' && !query && folder === null;
  const groupedRef = useRef(grouped);
  groupedRef.current = grouped;
  const recentExtra = folder?.exact ? { exact: true } : {};
  const load = useCallback(async (more: boolean, current: readonly RecallHit[]) => {
    if (loading.current) return;
    loading.current = true;
    const mine = more ? gen.current : ++gen.current;
    try {
      let page: RecallHit[];
      if (query) page = await client.call('recall.search', { query, limit: RECALL.search.maxLimit, ...filters });
      else {
        const last = more ? current.at(-1) : undefined;
        page = await client.call('recall.recent', { limit: RECALL.recent.defaultLimit, ...filters, ...recentExtra, ...(last ? { before: last.updatedAt, beforeId: last.id } : {}) });
      }
      if (mine !== gen.current || groupedRef.current) return;
      setRows((r) => (more ? [...r, ...page.filter((h) => !r.some((x) => x.id === h.id))] : page));
      setDone(query ? true : page.length < RECALL.recent.defaultLimit);
      setPhase('ready');
    } catch {
      if (mine === gen.current && !groupedRef.current) setPhase('error');
    } finally { loading.current = false; }
  }, [client, query, filters, folder?.exact]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new search or filter starts again from the newest; the index finishing a build refreshes it too.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => { if (grouped) return; loading.current = false; setPhase('loading'); setDone(false); void load(false, []); }, [load, grouped, state === 'ready' || state === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMore = useCallback(() => { void load(true, rowsRef.current); }, [load]);

  // ticket 1405: the By folder pages (folders with the newest chat first, RECALL.folders.defaultLimit at a time).
  const groupFilters = useMemo(() => ({ ...(cli !== 'all' ? { cli } : {}), ...(ownOnly ? { ownOnly: true } : {}) }), [cli, ownOnly]);
  const groupGen = useRef(0);
  const loadGroups = useCallback(async (offset: number) => {
    const mine = offset === 0 ? ++groupGen.current : groupGen.current;
    try {
      const page = await client.call('recall.folders', { limit: RECALL.folders.defaultLimit, offset, ...groupFilters });
      if (mine !== groupGen.current || !groupedRef.current) return;
      setGroups((g) => (offset === 0 ? page : [...g, ...page.filter((f) => !g.some((x) => x.folder === f.folder))]));
      setGroupsDone(page.length < RECALL.folders.defaultLimit);
      setPhase('ready');
    } catch {
      if (mine !== groupGen.current || !groupedRef.current) return;
      // A later page failing keeps the folders already shown.
      if (offset > 0) toast({ title: P.failed, tone: 'error' }); else setPhase('error');
    }
  }, [client, groupFilters]);
  useEffect(() => { if (!grouped) return; setPhase('loading'); setGroupsDone(false); void loadGroups(0); }, [grouped, loadGroups, state === 'ready' || state === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  // ticket 1555: the folder becomes a project through the ordinary `project.create`; one calm toast names it and offers Undo. Undo takes the project
  // out of Projects only (never anything on disk), and only while nothing but the chat this click opened was created in it.
  const addFolder = async (path: string, chatsAllowed = 0): Promise<{ id: string } | null> => {
    try {
      const p = await client.call('project.create', { path });
      store.setState((s) => ({ projects: { ...s.projects, [p.id]: p } }));
      const name = projectLabel(p);
      toast({
        title: P.added(name), durationMs: tuned('undoToastMs'),
        action: { label: P.undo, onClick: () => {
          if (Object.values(store.getState().sessions).filter((x) => x.projectId === p.id).length > chatsAllowed) { toast({ title: P.undoKept(name) }); return; }
          void (async () => {
            try {
              await client.call('project.archive', { projectId: p.id });
              await client.call('project.delete', { projectId: p.id });
              store.setState((s) => { const { [p.id]: _gone, ...rest } = s.projects; return { projects: rest, archiveRev: s.archiveRev + 1 }; });
              toast({ title: P.undone(name) });
            } catch { toast({ title: P.failed, tone: 'error' }); }
          })();
        } },
      });
      return p;
    } catch { toast({ title: P.addFailed, tone: 'error' }); return null; }
  };

  const resume = async (hit: RecallHit) => {
    const plan = resumePlan(hit, byFolder);
    if (plan.kind === 'open-held') { void actions.openChat(plan.projectId, plan.sessionId); return; }
    // ticket 1405: one click into the chat (the host adopts it); the Started elsewhere dialog only when it cannot.
    if (plan.kind === 'import') { await continueHere(actions, plan.projectId, hit.cli, hit.nativeId); return; }
    if (plan.kind === 'add-and-import') {
      const p = await addFolder(plan.folder, 1);
      if (p) await continueHere(actions, p.id, hit.cli, hit.nativeId);
    }
  };
  const turnOn = async () => {
    try {
      await client.call('settings.set', { recallIndex: true });
      setStatus(await client.call('recall.rebuild', {}));
    } catch { toast({ title: P.failed, tone: 'error' }); }
  };

  const items = useMemo<Item[]>(() => [...rows.map((hit): Item => ({ kind: 'hit', hit })), ...(!done && rows.length > 0 ? [{ kind: 'more' } as Item] : [])], [rows, done]);
  const projectEntries: MenuEntry[] = useMemo(() => [
    { kind: 'item', id: 'all', label: P.allProjects, checked: folder === null, onSelect: () => setFolder(null) },
    ...[...listed].sort((a, b) => projectLabel(a).localeCompare(projectLabel(b))).map((p): MenuEntry => ({ kind: 'item', id: p.id, label: projectLabel(p), checked: folder?.path === p.path, onSelect: () => setFolder({ path: p.path, name: projectLabel(p) }) })),
  ], [listed, folder]);

  const off = status !== null && !status.enabled;
  const unreadable = status?.unreadable ?? [];
  let body: ReactNode;
  if (off) {
    body = <EmptyState variant="page" icon={History} title={P.off} action={<Button variant="primary" size="sm" data-testid="past-chats-turn-on" onClick={() => void turnOn()}>{P.turnOn}</Button>} />;
  } else if (grouped && phase === 'ready' && groups.length > 0) {
    body = (
      <div role="list" aria-label={P.folderList} data-testid="past-folders" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        {groups.map((g) => (
          <div role="listitem" key={g.folder || '-'}>
            <FolderGroup group={g} now={now} projects={projects} projectByFolder={byFolder} onResume={(h) => void resume(h)} onRead={(h) => openPastChat(h.id, h.seq, '')}
              onShowAll={(x) => setFolder({ path: x.folder, name: x.folder ? folderName(x.folder) : P.folderNone, exact: true })} onAdd={(f) => void addFolder(f)} />
          </div>
        ))}
        {!groupsDone ? (
          <div className="flex justify-center p-2"><Button size="sm" variant="secondary" data-testid="past-folders-more" onClick={() => void loadGroups(groups.length)}>{P.moreFolders}</Button></div>
        ) : null}
      </div>
    );
  } else if (grouped && phase === 'ready') {
    body = <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{state === 'building' ? P.building(status?.chats ?? 0) : P.empty}</p>;
  } else if (phase === 'loading' && (grouped || rows.length === 0)) {
    body = state === 'building' ? <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{P.building(status?.chats ?? 0)}</p> : <SkeletonList rows={3} rowClassName="h-session-card" label="Loading past chats" />;
  } else if (phase === 'error') {
    body = <EmptyState variant="page" icon={History} title={P.failed} action={<Button size="sm" variant="secondary" onClick={() => { setPhase('loading'); void (grouped ? loadGroups(0) : load(false, [])); }}>{P.retry}</Button>} />;
  } else if (rows.length === 0) {
    body = <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{state === 'building' ? P.building(status?.chats ?? 0) : query ? P.noMatch(query) : P.empty}</p>;
  } else {
    body = (
      <VirtualList items={items} rowPx={RECALL.page.rowPx} role="list" label={P.title} className="min-h-0 flex-1 px-1 pb-1" getKey={(it) => (it.kind === 'more' ? 'more' : it.hit.id)}
        renderRow={(it) => it.kind === 'more' ? <MoreRow onVisible={loadMore} />
          : <Row hit={it.hit} now={now} projects={projects} projectByFolder={byFolder} onResume={(h) => void resume(h)} onRead={(h) => openPastChat(h.id, h.seq, query)} />} />
    );
  }
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" data-testid="projects-past">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <SearchField size="sm" label={`Search ${P.searchLabel}`} placeholder={`Search ${P.searchLabel}`} value={typed} onValueChange={setTyped} className="min-w-48 flex-1 basis-48" />
        <DropdownMenu label={P.projectFilter} align="end" entries={projectEntries} search={{ label: P.projectFilter, placeholder: P.projectFilter, empty: P.allProjects }}
          trigger={(p) => <Button {...p} size="xs" variant="secondary" data-testid="past-chats-project">{folder?.name ?? P.allProjects}<ChevronDown aria-hidden /></Button>} />
        {folder?.exact && view === 'folder' ? (
          <Button size="xs" variant="quiet" data-testid="past-folders-back" onClick={() => setFolder(null)}><ChevronLeft aria-hidden />{P.allFolders}</Button>
        ) : null}
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch aria-label={P.hideAgent} checked={ownOnly} onChange={(e) => setOwnOnly(e.target.checked)} />{P.hideAgent}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        <Segmented label={P.view.label} value={view} onValueChange={(v: View) => { setView(v); if (v === 'folder' && folder?.exact) setFolder(null); }}
          options={[{ value: 'folder' as View, label: P.view.byFolder }, { value: 'newest' as View, label: P.view.newest }]} />
        <Segmented label={P.allTools} value={cli} onValueChange={setCli} options={[{ value: 'all' as CliFilter, label: P.allTools }, ...RECALL_CLIS.map((c) => ({ value: c as CliFilter, label: RECALL_CLI_NAMES[c] }))]} />
        {state === 'building' && rows.length > 0 ? <span role="status" className="text-xs tabular-nums text-muted-foreground">{P.building(status?.chats ?? 0)}</span> : null}
        {unreadable.length > 0 ? <span className="text-xs text-muted-foreground" data-testid="past-chats-unreadable">{P.unreadable(unreadable.map((u) => RECALL_CLI_NAMES[u.cli]).join(', '))}</span> : null}
      </div>
      <div className={cn('flex min-h-0 flex-1 flex-col')}>{body}</div>
    </div>
  );
}
