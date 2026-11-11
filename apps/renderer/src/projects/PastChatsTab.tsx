import { RECALL, RECALL_CLI_NAMES, RECALL_CLIS, type RecallCliId } from '#config';
import { ChevronDown, Copy, Ellipsis, History, Search } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RecallHit, RecallStatus } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { shortPath } from '../browse/Browser';
import { folderName, openPastChat, projectsByFolder, resumePlan, whenText, whereText } from '../recall/pastChat';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { isListedProject, projectLabel } from '../store/selectors';
import { Badge, Button, DropdownMenu, EmptyState, IconButton, type MenuEntry, Segmented, SkeletonList, Switch, toast, Tooltip, Truncate, VirtualList } from '../ui';
import { CliMark } from '../ui/CliMark';

const P = RECALL.page;
type CliFilter = 'all' | RecallCliId;
type Item = { kind: 'hit'; hit: RecallHit } | { kind: 'more' };

/** A CLI mark: the shared one where it has one; Codex (no driver here) gets the same box with its own two letters. */
function PastCliMark({ cli }: { cli: RecallCliId }) {
  if (cli === 'codex') {
    return <span data-cli-mark="codex" role="img" aria-label={RECALL_CLI_NAMES.codex} title={RECALL_CLI_NAMES.codex} className="inline-flex h-badge shrink-0 select-none items-center rounded-sm border border-border px-1 text-xs font-medium text-muted-foreground">{P.codexMark}</span>;
  }
  return <CliMark agent={cli} always size="sm" surface="panel" />;
}

/** Asks for the next page when its row scrolls into the window (the list only renders rows near the viewport). */
function MoreRow({ onVisible }: { onVisible(): void }) {
  useEffect(() => { onVisible(); }, [onVisible]);
  return <p role="status" className="flex h-full items-center px-3 text-xs text-muted-foreground">{P.loadingMore}</p>;
}

function Row({ hit, now, projects, projectByFolder, onResume, onRead }: {
  hit: RecallHit; now: number; projects: Readonly<Record<string, { id: string; name: string; path: string }>>; projectByFolder: ReadonlyMap<string, string>;
  onResume(hit: RecallHit): void; onRead(hit: RecallHit): void;
}) {
  const plan = resumePlan(hit, projectByFolder);
  const projectId = projectByFolder.get(hit.folder.replace(/\/+$/, ''));
  const where = whereText(projectId && projects[projectId] ? projects[projectId]!.name : undefined, hit.folder, shortPath);
  const cliName = RECALL_CLI_NAMES[hit.cli];
  const copy = P.resumeCommand[hit.cli];
  const menu: MenuEntry[] = copy ? [{ kind: 'item', id: 'copy-resume', label: P.copyResume, icon: Copy,
    onSelect: () => { void navigator.clipboard?.writeText(`${hit.folder ? `cd ${JSON.stringify(hit.folder)} && ` : ''}${copy(hit.nativeId)}`).then(() => toast({ title: P.copiedResume }), () => undefined); } }] : [];
  return (
    <div role="listitem" data-testid="past-chat-row" data-past-chat={hit.id} data-cli={hit.cli} data-held={hit.held ? '' : undefined} className="group flex h-full items-center gap-3 rounded-md px-3 text-sm transition-quick state-fill">
      <PastCliMark cli={hit.cli} />
      <span className="flex min-w-0 flex-[3] flex-col justify-center">
        <Truncate text={hit.title || RECALL.copy.untitled} className="font-medium text-foreground" />
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Truncate text={where} full={hit.folder || undefined} className="min-w-0 max-w-64" />
          {hit.agent ? <span>{RECALL.copy.agentTag}</span> : null}
        </span>
      </span>
      <span className="hidden w-52 shrink-0 text-xs tabular-nums text-muted-foreground @xl:block" data-testid="past-chat-when">{whenText(hit, now, formatAge)}</span>
      <span className="flex w-16 shrink-0 justify-start">{hit.held ? <Badge tone="neutral">{P.inIdx}</Badge> : null}</span>
      <div className="flex w-80 shrink-0 items-center justify-end gap-1">
        {plan.kind === 'read-only' ? (
          <Tooltip label={P.readOnlyWhy(cliName)}>
            <span data-testid="past-chat-readonly" className="px-1 text-xs text-muted-foreground">{P.readOnly}</span>
          </Tooltip>
        ) : plan.kind === 'none' ? null : (
          <Button size="sm" variant={plan.kind === 'open-held' ? 'outline' : 'primary'} data-testid="past-chat-resume" data-plan={plan.kind} onClick={() => onResume(hit)}
            aria-label={`${plan.kind === 'open-held' ? P.open : plan.kind === 'add-and-import' ? P.addAndResume : P.resume}: ${hit.title}`}>
            {plan.kind === 'open-held' ? P.open : plan.kind === 'add-and-import' ? P.addAndResume : P.resume}
          </Button>
        )}
        <Button size="sm" variant="ghost" data-testid="past-chat-read" aria-label={`${P.read}: ${hit.title}`} onClick={() => onRead(hit)}>{P.read}</Button>
        {menu.length > 0 ? (
          <DropdownMenu label={P.more} align="end" entries={menu} trigger={(p) => <IconButton {...p} label={`${P.more}: ${hit.title}`} size="sm" variant="ghost-muted"><Ellipsis /></IconButton>} />
        ) : <span aria-hidden className="size-control-sm shrink-0" />}
      </div>
    </div>
  );
}

/**
 * ticket 1165 (wave 4): Past chats, every chat the CLIs saved on this Mac, newest first (`recall.recent`; with words in the box, `recall.search`). Reading
 * never changes a CLI's files. Resume follows the reader's rules: a chat held here opens, a Claude/Gemini/Grok/Cursor chat in a project is imported there,
 * one in a folder that is not a project adds the folder first, and a Codex chat is read-only (said on its row; there is no Resume).
 */
export function PastChatsTab() {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const projects = useIdx((s) => s.projects);
  const now = useNow(RECALL.page.clockMs);
  const [status, setStatus] = useState<RecallStatus | null>(null);
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const [cli, setCli] = useState<CliFilter>('all');
  const [folder, setFolder] = useState<{ path: string; name: string } | null>(null);
  const [ownOnly, setOwnOnly] = useState(true);
  const [rows, setRows] = useState<RecallHit[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [done, setDone] = useState(false);
  const loading = useRef(false);
  const gen = useRef(0);
  const listed = useMemo(() => Object.values(projects).filter(isListedProject), [projects]);
  const byFolder = useMemo(() => projectsByFolder(projects), [projects]);

  useEffect(() => { const t = setTimeout(() => setQuery(typed.trim()), P.debounceMs); return () => clearTimeout(t); }, [typed]);

  const refreshStatus = useCallback(() => client.call('recall.status', {}).then(setStatus, () => undefined), [client]);
  useEffect(() => { void refreshStatus(); }, [refreshStatus]);
  const state = status?.state;
  useEffect(() => {
    if (state !== 'building') return;
    const t = setInterval(() => { void refreshStatus(); }, P.statusPollMs);
    return () => clearInterval(t);
  }, [state, refreshStatus]);

  const filters = useMemo(() => ({ ...(cli !== 'all' ? { cli } : {}), ...(folder ? { folder: folder.path } : {}), ...(ownOnly ? { ownOnly: true } : {}) }), [cli, folder, ownOnly]);
  const load = useCallback(async (more: boolean, current: readonly RecallHit[]) => {
    if (loading.current) return;
    loading.current = true;
    const mine = more ? gen.current : ++gen.current;
    try {
      let page: RecallHit[];
      if (query) page = await client.call('recall.search', { query, limit: RECALL.search.maxLimit, ...filters });
      else {
        const last = more ? current.at(-1) : undefined;
        page = await client.call('recall.recent', { limit: RECALL.recent.defaultLimit, ...filters, ...(last ? { before: last.updatedAt, beforeId: last.id } : {}) });
      }
      if (mine !== gen.current) return;
      setRows((r) => (more ? [...r, ...page.filter((h) => !r.some((x) => x.id === h.id))] : page));
      setDone(query ? true : page.length < RECALL.recent.defaultLimit);
      setPhase('ready');
    } catch {
      if (mine === gen.current) setPhase('error');
    } finally { loading.current = false; }
  }, [client, query, filters]);
  // A new search or filter starts again from the newest; the index finishing a build refreshes it too.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => { loading.current = false; setPhase('loading'); setDone(false); void load(false, []); }, [load, state === 'ready' || state === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMore = useCallback(() => { void load(true, rowsRef.current); }, [load]);

  const resume = async (hit: RecallHit) => {
    const plan = resumePlan(hit, byFolder);
    if (plan.kind === 'open-held') { void actions.openChat(plan.projectId, plan.sessionId); return; }
    if (plan.kind === 'import') { actions.openImport(plan.projectId, { cli: hit.cli as 'claude', nativeId: hit.nativeId }); return; }
    if (plan.kind === 'add-and-import') {
      try {
        const p = await client.call('project.create', { path: plan.folder });
        store.setState((s) => ({ projects: { ...s.projects, [p.id]: p } }));
        actions.openImport(p.id, { cli: hit.cli as 'claude', nativeId: hit.nativeId });
      } catch { toast({ title: "Couldn't add the folder", tone: 'error' }); }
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
    body = <EmptyState variant="page" icon={History} title={P.off} action={<Button size="sm" data-testid="past-chats-turn-on" onClick={() => void turnOn()}>{P.turnOn}</Button>} />;
  } else if (phase === 'loading' && rows.length === 0) {
    body = state === 'building' ? <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{P.building(status?.chats ?? 0)}</p> : <SkeletonList rows={3} rowClassName="h-session-card" label="Loading past chats" />;
  } else if (phase === 'error') {
    body = <EmptyState variant="page" icon={History} title={P.failed} action={<Button size="sm" variant="outline" onClick={() => { setPhase('loading'); void load(false, []); }}>{P.retry}</Button>} />;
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
        <label className="relative flex min-w-48 flex-1 basis-48 items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2 size-icon-sm text-muted-foreground" />
          <input type="search" aria-label={`Search ${P.searchLabel}`} placeholder={`Search ${P.searchLabel}`} value={typed} autoFocus onChange={(e) => setTyped(e.target.value)}
            className="h-control-sm w-full rounded-md border border-field-border bg-background pl-7 pr-2 text-sm text-foreground transition-quick placeholder:text-muted-foreground focus-visible:border-[var(--idx-focus)] focus-visible:shadow-[0_0_0_1px_var(--idx-focus)] focus-visible:outline-none" />
        </label>
        <DropdownMenu label={P.projectFilter} align="end" entries={projectEntries} search={{ label: P.projectFilter, placeholder: P.projectFilter, empty: P.allProjects }}
          trigger={(p) => <Button {...p} size="xs" variant="outline" data-testid="past-chats-project">{folder?.name ?? P.allProjects}<ChevronDown aria-hidden /></Button>} />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch aria-label={P.hideAgent} checked={ownOnly} onChange={(e) => setOwnOnly(e.target.checked)} />{P.hideAgent}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        <Segmented label={P.allTools} value={cli} onValueChange={setCli} options={[{ value: 'all' as CliFilter, label: P.allTools }, ...RECALL_CLIS.map((c) => ({ value: c as CliFilter, label: RECALL_CLI_NAMES[c] }))]} />
        {state === 'building' && rows.length > 0 ? <span role="status" className="text-xs tabular-nums text-muted-foreground">{P.building(status?.chats ?? 0)}</span> : null}
        {unreadable.length > 0 ? <span className="text-xs text-muted-foreground" data-testid="past-chats-unreadable">{P.unreadable(unreadable.map((u) => RECALL_CLI_NAMES[u.cli]).join(', '))}</span> : null}
      </div>
      <div className={cn('flex min-h-0 flex-1 flex-col')}>{body}</div>
    </div>
  );
}
