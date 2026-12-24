import { ACTION_COPY, ARCHIVE_PAGE, DANGER_DIALOGS, LIST_CAPS, PRODUCT_NAME, PROJECTS_PAGE, RENDERER } from '#config';
import { folderShown } from '@idx/protocol/config';
import { Archive as ArchiveIcon, ArrowDown, ArrowUp, MessageSquare, Search } from 'lucide-react';
import { type CSSProperties, useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { cn } from '../lib/cn';
import { compactTime, plainWhen } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdxStore } from '../store/context';
import { isSandbox, projectLabel } from '../store/selectors';
import { AsyncBoundary, Button, Card, Check, Dialog, DialogFooter, EmptyState, IconButton, SearchField, SkeletonList, TextLink, Tooltip, TruncatePath } from '../ui';
import { DropdownMenu, type MenuEntry } from '../ui/DropdownMenu';
import { ShowAllButton, useCappedList } from '../ui/ListControls';
import { type ArchiveEntry, type ArchiveSort, type ArchiveSortKey, DEFAULT_ARCHIVE_SORT, canDelete, matchesArchive, reasonText, sortArchive } from '../archive/entries';
import { useArchive, useArchiveOps } from '../archive/useArchive';
import { MoreIcon } from '../ui/icons';

/** One grid for the whole table (rows are subgrids), so every row's columns line up; Name takes the free width. */
const TABLE_COLUMNS = 'auto minmax(12rem,1fr) auto minmax(5rem,10rem) auto minmax(6rem,12rem) auto';
/** ticket 469: a narrow pane drops columns instead of scrolling the table sideways (Restore must always be in reach): by + kind go first, then project + date. Hidden cells leave the grid, so the template follows. */
const TABLE_RESPONSIVE = '[grid-template-columns:auto_minmax(0,1fr)_auto] @2xl:[grid-template-columns:auto_minmax(10rem,1fr)_minmax(5rem,10rem)_auto_auto] @4xl:[grid-template-columns:var(--archive-cols)]';
const HIDE_BELOW: Record<ArchiveSortKey | 'actions', string> = { name: '', kind: 'hidden @4xl:block', project: 'hidden @2xl:block', archived: 'hidden @2xl:block', by: 'hidden @4xl:block', actions: '' };
const rowClass = 'col-span-full grid min-h-row-slim grid-cols-subgrid items-center gap-x-4 border-b border-border px-4 py-1 last:border-b-0';
const COLUMNS: readonly ArchiveSortKey[] = ['name', 'kind', 'project', 'archived', 'by'];
const dateOf = (e: ArchiveEntry) => plainWhen(e.archivedAt ?? e.lastAt);
const entryText = (e: ArchiveEntry) => `${e.title} ${e.where}`;

/**
 * ticket 174, ticket 455, ticket 1165: the Archive, now the Archived tab of Projects (it was a page of its own). Everything archived is hidden, never deleted, and lives
 * here as one-line rows (Name, Kind, Project, Archived, by) you can sort and search. Restore (one or many) puts it back in its
 * project and lists; Delete… (in the row's ⋯ menu; projects and sandboxes only, after a confirm) is the only way anything is deleted.
 * ticket 655: a chat row has no ⋯ and no Delete…: chats are never deleted, only archived.
 */
export function ArchivedTab() {
  return <ArchivedTabView data={useArchive()} />;
}

/** The tab's body over archive data the page already loaded (it shows the count in its tab label from the same load). */
export function ArchivedTabView({ data }: { data: ReturnType<typeof useArchive> }) {
  const actions = useActions();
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
  const toggle = (key: string) => setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const chosen = all.filter((e) => picked.has(e.key));
  const restore = async (entries: readonly ArchiveEntry[]) => {
    setBusy(true);
    const done = await ops.restore(entries);
    setPicked((p) => { const n = new Set(p); for (const e of done) n.delete(e.key); return n; });
    setBusy(false);
  };
  // ticket 1183 r2: an empty archive is one centred message: no search box, no rule line over nothing.
  const empty = data.status === 'ready' && all.length === 0;
  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.key));
  const sortBy = (key: ArchiveSortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'archived' ? 'desc' : 'asc' }));

  return (
    <div className="@container h-full min-h-0 w-full" data-testid="projects-archived">
      <section aria-label="Archive" data-archive-page
        className="flex h-full w-full min-h-0 flex-col gap-3 p-3">
        {empty ? null : <><div className="flex flex-wrap items-center gap-2">
          <SearchField size="sm" label="Search the archive" placeholder="Search the archive" value={query} onValueChange={setQuery} className="min-w-0 flex-1" />
          {shown.length > 0 ? (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Check checked={allShownPicked} aria-label="Select all shown"
                onChange={() => setPicked(allShownPicked ? new Set() : new Set(shown.map((e) => e.key)))} />Select all
            </label>
          ) : null}
          {chosen.length > 0 ? (
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void restore(chosen)}>Restore {chosen.length === 1 ? 'selected' : `${chosen.length} selected`}</Button>
          ) : null}
        </div>
        <p className="px-1 text-xs text-muted-foreground" data-testid="projects-archive-rule">
          {idleDays > 0 ? PROJECTS_PAGE.archivedRule(idleDays) : PROJECTS_PAGE.archivedRuleOff}{' \u00b7 '}
          <TextLink data-testid="projects-archive-rule-change" onClick={() => actions.openSettings('data', { reveal: { key: 'sandboxCleanupDays' } })}>{PROJECTS_PAGE.archivedRuleChange}</TextLink>
        </p></>}
        <div className="min-h-0 flex-1 overflow-auto">
          <AsyncBoundary status={data.status} error={data.error} onRetry={data.retry} errorTitle="The archive didn't load"
            isEmpty={all.length === 0} skeleton={<SkeletonList rows={3} label="Loading the archive" />}
            empty={<EmptyState variant="page" icon={ArchiveIcon} title="Nothing archived" description={`Archived projects, scratch folders and chats show up here. ${PRODUCT_NAME} never deletes them.`} />}>
            {shown.length === 0 ? <p role="status" className="px-2 py-4 text-sm text-muted-foreground">{ACTION_COPY.noMatch('archived items', query)}</p> : (
              <Card padded={false}>
                <div role="table" aria-label="Archived items" className={cn('grid', TABLE_RESPONSIVE)} style={{ '--archive-cols': TABLE_COLUMNS } as CSSProperties}>
                  <div role="row" className={cn(rowClass, 'sticky top-0 layer-sticky rounded-t-lg bg-card text-xs text-muted-foreground')}>
                    <span aria-hidden className="size-icon" />
                    {COLUMNS.map((k) => (
                      <span key={k} role="columnheader" aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('min-w-0', HIDE_BELOW[k])}>
                        <Button variant="quiet" size="sm" onClick={() => sortBy(k)} className="-ml-2">
                          {ARCHIVE_PAGE.columns[k]}
                          {sort.key === k ? (sort.dir === 'asc' ? <ArrowUp aria-hidden className="size-icon-sm" /> : <ArrowDown aria-hidden className="size-icon-sm" />) : null}
                        </Button>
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
              </Card>
            )}
          </AsyncBoundary>
        </div>
        <DeleteProjectDialog project={deleting} onCancel={() => setDeleting(null)}
          onConfirm={(p) => { setDeleting(null); void ops.remove(p).then((ok) => { if (ok) setPicked((s) => { const n = new Set(s); n.delete(`project:${p.id}`); return n; }); }); }} />
      </section>
    </div>
  );
}

/** One line per entry. Restore is always there; ⋯ (Delete…) only on project and sandbox rows (ticket 655: chats are never deleted). */
function Row({ e, picked, toggle, now, idleDays, busy, onRestore, onDelete }: {
  e: ArchiveEntry; picked: boolean; toggle(key: string): void; now: number; idleDays: number; busy: boolean; onRestore(): void; onDelete(p: Project): void;
}) {
  const deletable = canDelete(e) && !!e.project;
  const entries: MenuEntry[] = deletable ? [{
    kind: 'item', id: 'delete', label: ARCHIVE_PAGE.delete, destructive: true,
    onSelect: () => { if (e.project) onDelete(e.project); },
  }] : [];
  const label = ARCHIVE_PAGE.menuLabel(e.title);
  return (
    <div role="row" className={rowClass} data-archive-row={e.key} data-archive-kind={e.kind}>
      <span role="cell" className="flex items-center">
        <Check aria-label={`Select ${e.title}`} checked={picked} onChange={() => toggle(e.key)} />
      </span>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        {e.project ? <PlaceIcon project={e.project} className="size-icon shrink-0 text-muted-foreground" /> : <MessageSquare aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
        <Tooltip bare label={e.title}><span className="truncate text-sm font-medium">{e.title}</span></Tooltip>
      </span>
      <span role="cell" className={cn('text-xs text-muted-foreground', HIDE_BELOW.kind)}>{ARCHIVE_PAGE.kind[e.group]}</span>
      <Tooltip bare label={e.where}><span role="cell" className={cn('truncate text-xs text-muted-foreground', HIDE_BELOW.project)}>{e.where}</span></Tooltip>
      <Tooltip bare label={dateOf(e)}><span role="cell" aria-description={dateOf(e)} className={cn('whitespace-nowrap text-xs text-muted-foreground tabular-nums', HIDE_BELOW.archived)}>{compactTime(e.archivedAt ?? e.lastAt, now)}</span></Tooltip>
      <Tooltip bare label={reasonText(e, idleDays)}><span role="cell" className={cn('truncate text-xs text-muted-foreground', HIDE_BELOW.by)}>{reasonText(e, idleDays)}</span></Tooltip>
      <span role="cell" className="flex items-center justify-end gap-1">
        <Button size="sm" variant="secondary" disabled={busy} aria-label={`Restore ${e.title}`} onClick={onRestore}>Restore</Button>
        {deletable ? (
          <DropdownMenu label={label} align="end" entries={entries}
            trigger={(p) => <IconButton {...p} label={label} size="sm" variant="quiet"><MoreIcon /></IconButton>} />
        ) : <span aria-hidden className="size-control-sm shrink-0" />}
      </span>
    </div>
  );
}

/** Delete… asks first and says exactly what goes: a sandbox's folder (the app's own) goes; a folder you added never does. */
function DeleteProjectDialog({ project, onCancel, onConfirm }: { project: Project | null; onCancel(): void; onConfirm(p: Project): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const name = project ? projectLabel(project) : '';
  const sandbox = isSandbox(project ?? undefined);
  const D = DANGER_DIALOGS.archiveDelete;
  // The path and what stays (the folder, the chats) are the danger copy. A shorter line hid both.
  const description = !project ? '' : sandbox ? D.deleteLost() : D.removeLost(project.path);
  return (
    <Dialog open={project !== null} onOpenChange={(o) => { if (!o) onCancel(); }} severity="danger" title={sandbox ? D.deleteTitle(name) : D.removeTitle(name)}
      description={description} initialFocusRef={cancel}>
      {project ? <p className="flex min-w-0 gap-1 px-4 pt-2 text-sm text-muted-foreground" data-testid="remove-folder"><span className="shrink-0">{D.folderLabel}:</span><TruncatePath path={folderShown(project.path)} className="font-mono text-foreground" /></p> : null}
      <DialogFooter>
        <Button ref={cancel} variant="secondary" onClick={onCancel}>{DANGER_DIALOGS.cancel}</Button>
        <Button variant="danger" solid onClick={() => { if (project) onConfirm(project); }}>{sandbox ? D.deleteConfirm : D.removeConfirm}</Button>
      </DialogFooter>
    </Dialog>
  );
}
