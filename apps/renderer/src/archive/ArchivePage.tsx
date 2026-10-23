import { ACTION_COPY, ARCHIVE_PAGE, keysFor, LIST_CAPS, PRODUCT_NAME, RENDERER } from '#config';
import { Archive as ArchiveIcon, ArrowDown, ArrowLeft, ArrowUp, Ellipsis, MessageSquare, Search } from 'lucide-react';
import { type CSSProperties, useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { cn } from '../lib/cn';
import { relativeAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdxStore } from '../store/context';
import { isSandbox, projectLabel } from '../store/selectors';
import { AsyncBoundary, Button, Dialog, EmptyState, IconButton, SkeletonList, Tooltip } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { ShowAllButton, useCappedList } from '../ui/ListControls';
import { type ArchiveEntry, type ArchiveSort, type ArchiveSortKey, DEFAULT_ARCHIVE_SORT, deleteBlocker, matchesArchive, reasonText, sortArchive } from './entries';
import { useArchive, useArchiveOps } from './useArchive';

/** One grid for the whole table (rows are subgrids), so every row's columns line up; Name takes the free width. */
const TABLE_COLUMNS = 'auto minmax(0,1fr) auto minmax(6rem,14rem) auto auto auto';
/** ticket 469: a narrow pane drops columns instead of scrolling the table sideways (Restore must always be in reach): by + kind go first, then project + date. Hidden cells leave the grid, so the template follows. */
const TABLE_RESPONSIVE = '[grid-template-columns:auto_minmax(0,1fr)_auto] @2xl:[grid-template-columns:auto_minmax(0,1fr)_minmax(6rem,12rem)_auto_auto] @4xl:[grid-template-columns:var(--archive-cols)]';
const HIDE_BELOW: Record<ArchiveSortKey | 'actions', string> = { name: '', kind: 'hidden @4xl:block', project: 'hidden @2xl:block', archived: 'hidden @2xl:block', by: 'hidden @4xl:block', actions: '' };
const rowClass = 'col-span-full grid min-h-row-slim grid-cols-subgrid items-center gap-x-4 border-b border-border px-4 py-1 last:border-b-0';
const COLUMNS: readonly ArchiveSortKey[] = ['name', 'kind', 'project', 'archived', 'by'];
const dateOf = (e: ArchiveEntry) => new Date(e.archivedAt ?? e.lastAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const entryText = (e: ArchiveEntry) => `${e.title} ${e.where}`;

/**
 * ticket 174, ticket 455: the Archive, a full in-window page (never a modal). Everything archived is hidden, never deleted, and lives
 * here as one-line rows (Name, Kind, Project, Archived, by) you can sort and search. Restore (one or many) puts it back in its
 * project and lists; Delete… (in the row's ⋯ menu; projects and sandboxes only, after a confirm) is the only way anything is deleted.
 */
export function ArchivePage() {
  const actions = useActions();
  const data = useArchive();
  const ops = useArchiveOps();
  const now = useNow(RENDERER.ageTickMs);
  const store = useIdxStore();
  // A search handed over by the project menu is used once.
  const [query, setQuery] = useState(() => { const q = store.getState().archiveQuery; if (q) store.setState({ archiveQuery: '' }); return q; });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState<ArchiveSort>(DEFAULT_ARCHIVE_SORT);
  const all = data.data?.entries ?? [];
  const idleDays = data.data?.idleDays ?? 0;
  const shown = useMemo(() => sortArchive(all.filter((e) => matchesArchive(e, query)), sort, idleDays), [all, query, sort, idleDays]);
  const list = useCappedList(shown, { cap: LIST_CAPS.archive, text: entryText, filterOver: Number.MAX_SAFE_INTEGER });
  const back = () => actions.closeSettings();
  const toggle = (key: string) => setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const chosen = all.filter((e) => picked.has(e.key));
  const restore = async (entries: readonly ArchiveEntry[]) => {
    setBusy(true);
    const done = await ops.restore(entries);
    setPicked((p) => { const n = new Set(p); for (const e of done) n.delete(e.key); return n; });
    setBusy(false);
  };
  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.key));
  const sortBy = (key: ArchiveSortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'archived' ? 'desc' : 'asc' }));

  return (
    <div className="@container h-full min-h-0 w-full">
      <section aria-label="Archive" data-archive-page
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target instanceof HTMLInputElement && e.target.value)) { e.preventDefault(); back(); } }}
        className="mx-auto flex h-full w-full max-w-page-wide min-h-0 flex-col gap-3 px-page-gutter pt-3 pb-3">
        <header className="flex items-center gap-2">
          <Tooltip label={ACTION_COPY.backToChats} keys={keysFor('close.focused')}>
            <IconButton label={ACTION_COPY.backToChats} size="sm" variant="ghost-muted" onClick={back}><ArrowLeft /></IconButton>
          </Tooltip>
          <h1 className="flex min-w-0 items-center gap-2 text-base font-semibold text-foreground">
            <ArchiveIcon aria-hidden className="size-icon shrink-0 text-muted-foreground" />Archive
            <span className="font-normal text-muted-foreground tabular-nums">{all.length > 0 ? `· ${all.length}` : ''}</span>
          </h1>
        </header>
        <p className="px-1 text-xs text-muted-foreground">Archived items are hidden, never deleted. Restore puts one back where it was.</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-control-sm min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2">
            <Search aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
            <input type="search" aria-label="Search the archive" placeholder="Search the archive" value={query} autoFocus
              onChange={(e) => setQuery(e.target.value)}
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-subtle-foreground" />
          </label>
          {shown.length > 0 ? (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" className="accent-primary" checked={allShownPicked} aria-label="Select all shown"
                onChange={() => setPicked(allShownPicked ? new Set() : new Set(shown.map((e) => e.key)))} />Select all
            </label>
          ) : null}
          {chosen.length > 0 ? (
            <Button size="sm" disabled={busy} onClick={() => void restore(chosen)}>Restore {chosen.length === 1 ? 'selected' : `${chosen.length} selected`}</Button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <AsyncBoundary status={data.status} error={data.error} onRetry={data.retry} errorTitle="The archive didn't load"
            isEmpty={all.length === 0} skeleton={<SkeletonList rows={3} label="Loading the archive" />}
            empty={<EmptyState compact icon={ArchiveIcon} title="Nothing archived" description={`Archived projects, sandboxes and chats show up here. ${PRODUCT_NAME} never deletes them.`} />}>
            {shown.length === 0 ? <p role="status" className="px-2 py-4 text-sm text-muted-foreground">{ACTION_COPY.noMatch('archived items', query)}</p> : (
              <div className="rounded-xl border border-border bg-card">
                <div role="table" aria-label="Archived items" className={cn('grid', TABLE_RESPONSIVE)} style={{ '--archive-cols': TABLE_COLUMNS } as CSSProperties}>
                  <div role="row" className={cn(rowClass, 'sticky top-0 z-10 rounded-t-xl bg-card text-xs text-muted-foreground')}>
                    <span aria-hidden className="size-icon" />
                    {COLUMNS.map((k) => (
                      <span key={k} role="columnheader" aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('min-w-0', HIDE_BELOW[k])}>
                        <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 rounded-sm py-1 transition-quick hover:text-foreground">
                          {ARCHIVE_PAGE.columns[k]}
                          {sort.key === k ? (sort.dir === 'asc' ? <ArrowUp aria-hidden className="size-icon-sm" /> : <ArrowDown aria-hidden className="size-icon-sm" />) : null}
                        </button>
                      </span>
                    ))}
                    <span aria-hidden />
                  </div>
                  {list.shown.map((e) => (
                    <Row key={e.key} e={e} picked={picked.has(e.key)} toggle={toggle} now={now} idleDays={idleDays} busy={busy}
                      onRestore={() => void restore([e])} onDelete={(p) => setDeleting(p)} />
                  ))}
                </div>
                <ShowAllButton list={list} noun="items" />
              </div>
            )}
          </AsyncBoundary>
        </div>
        <DeleteProjectDialog project={deleting} onCancel={() => setDeleting(null)}
          onConfirm={(p) => { setDeleting(null); void ops.remove(p).then((ok) => { if (ok) setPicked((s) => { const n = new Set(s); n.delete(`project:${p.id}`); return n; }); }); }} />
      </section>
    </div>
  );
}

/** One line per entry. Restore is always there; ⋯ always holds Delete…, which says why when it cannot run. */
function Row({ e, picked, toggle, now, idleDays, busy, onRestore, onDelete }: {
  e: ArchiveEntry; picked: boolean; toggle(key: string): void; now: number; idleDays: number; busy: boolean; onRestore(): void; onDelete(p: Project): void;
}) {
  const blocker = deleteBlocker(e);
  const entries: MenuEntry[] = [{
    kind: 'item', id: 'delete', label: ARCHIVE_PAGE.delete, destructive: true, disabled: blocker !== null || !e.project,
    ...(blocker ? { description: ARCHIVE_PAGE.deleteBlocked[blocker] } : {}),
    onSelect: () => { if (e.project && !blocker) onDelete(e.project); },
  }];
  const label = ARCHIVE_PAGE.menuLabel(e.title);
  return (
    <div role="row" className={rowClass} data-archive-row={e.key}>
      <span role="cell" className="flex items-center">
        <input type="checkbox" className="accent-primary" aria-label={`Select ${e.title}`} checked={picked} onChange={() => toggle(e.key)} />
      </span>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        {e.project ? <PlaceIcon project={e.project} className="size-icon shrink-0 text-muted-foreground" /> : <MessageSquare aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
        <span className="truncate text-sm font-medium" title={e.title}>{e.title}</span>
      </span>
      <span role="cell" className={cn('text-xs text-muted-foreground', HIDE_BELOW.kind)}>{ARCHIVE_PAGE.kind[e.group]}</span>
      <span role="cell" className={cn('truncate text-xs text-muted-foreground', HIDE_BELOW.project)} title={e.where}>{e.where}</span>
      <span role="cell" className={cn('whitespace-nowrap text-xs text-muted-foreground tabular-nums', HIDE_BELOW.archived)} title={dateOf(e)}>{relativeAge(now - (e.archivedAt ?? e.lastAt))} · {dateOf(e)}</span>
      <span role="cell" className={cn('whitespace-nowrap text-xs text-muted-foreground', HIDE_BELOW.by)}>{reasonText(e, idleDays)}</span>
      <span role="cell" className="flex items-center justify-end gap-1">
        <Button size="sm" variant="outline" disabled={busy} aria-label={`Restore ${e.title}`} onClick={onRestore}>Restore</Button>
        <DropdownMenu label={label} align="end" entries={entries}
          trigger={(p) => <IconButton {...p} label={label} size="sm" variant="ghost-muted"><Ellipsis /></IconButton>} />
      </span>
    </div>
  );
}

/** Delete… asks first and says exactly what goes: a sandbox's folder (the app's own) goes; a folder you added never does. */
function DeleteProjectDialog({ project, onCancel, onConfirm }: { project: Project | null; onCancel(): void; onConfirm(p: Project): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const name = project ? projectLabel(project) : '';
  const sandbox = isSandbox(project ?? undefined);
  const description = !project ? '' : sandbox
    ? `Its chats and its folder (${project.path}) are deleted. This can't be undone.`
    : `Its chats leave ${PRODUCT_NAME}. Your folder (${project.path}) is not touched.`;
  return (
    <Dialog open={project !== null} onOpenChange={(o) => { if (!o) onCancel(); }} title={sandbox ? `Delete “${name}” for good?` : `Remove “${name}” for good?`}
      description={description} initialFocusRef={cancel}>
      <div className="flex items-center justify-end gap-2 p-4">
        <Button ref={cancel} variant="outline" onClick={onCancel}>Cancel</Button>
        <Button variant="destructive" onClick={() => { if (project) onConfirm(project); }}>{sandbox ? 'Delete' : 'Remove'}</Button>
      </div>
    </Dialog>
  );
}
