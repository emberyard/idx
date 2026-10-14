import { keysFor, LIST_CAPS, PRODUCT_NAME, RENDERER } from '#config';
import { Archive as ArchiveIcon, ArrowLeft, MessageSquare, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdxStore } from '../store/context';
import { isSandbox, projectLabel } from '../store/selectors';
import { AsyncBoundary, Button, Dialog, EmptyState, IconButton, SkeletonList, Tooltip } from '../ui';
import { ShowAllButton, useCappedList } from '../ui/ListControls';
import { ARCHIVE_GROUPS, type ArchiveEntry, type ArchiveGroup, matchesArchive, reasonText } from './entries';
import { useArchive, useArchiveOps } from './useArchive';

const rowClass = 'flex min-h-row-slim items-center gap-3 border-b border-border px-4 py-2 last:border-b-0';
const dateOf = (e: ArchiveEntry) => new Date(e.archivedAt ?? e.lastAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const entryText = (e: ArchiveEntry) => `${e.title} ${e.where}`;

/**
 * ticket 174: the Archive, a full in-window page (never a modal). Everything archived is hidden, never deleted, and lives
 * here: searchable, grouped Projects / Sandboxes / Chats, with when and why it was archived. Restore (one or many) puts
 * it back in its project and lists; Delete… (projects and sandboxes, after a confirm) is the only way anything is deleted.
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
  const all = data.data?.entries ?? [];
  const idleDays = data.data?.idleDays ?? 0;
  const shown = useMemo(() => all.filter((e) => matchesArchive(e, query)), [all, query]);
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

  return (
    <section aria-label="Archive" data-archive-page
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target instanceof HTMLInputElement && e.target.value)) { e.preventDefault(); back(); } }}
      className="mx-auto flex h-full w-full max-w-browser min-h-0 flex-col gap-3 px-gutter pt-3 pb-3">
      <header className="flex items-center gap-2">
        <Tooltip label="Back to the chat" keys={keysFor('close.focused')}>
          <IconButton label="Back to the chat" size="sm" variant="ghost-muted" onClick={back}><ArrowLeft /></IconButton>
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
            className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-subtle-foreground" />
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
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AsyncBoundary status={data.status} error={data.error} onRetry={data.retry} errorTitle="The archive didn't load"
          isEmpty={all.length === 0} skeleton={<SkeletonList rows={3} label="Loading the archive" />}
          empty={<EmptyState compact icon={ArchiveIcon} title="Nothing archived" description={`Archived projects, sandboxes and chats show up here. ${PRODUCT_NAME} never deletes them.`} />}>
          {shown.length === 0 ? <p role="status" className="px-2 py-4 text-sm text-muted-foreground">Nothing archived matches “{query.trim()}”.</p> : (
            <div className="flex flex-col gap-5">
              {ARCHIVE_GROUPS.map((g) => (
                <Group key={g} group={g} entries={shown.filter((e) => e.group === g)} picked={picked} toggle={toggle} now={now} idleDays={idleDays} busy={busy}
                  onRestore={(e) => void restore([e])} onDelete={(p) => setDeleting(p)} />
              ))}
            </div>
          )}
        </AsyncBoundary>
      </div>
      <DeleteProjectDialog project={deleting} onCancel={() => setDeleting(null)}
        onConfirm={(p) => { setDeleting(null); void ops.remove(p).then((ok) => { if (ok) setPicked((s) => { const n = new Set(s); n.delete(`project:${p.id}`); return n; }); }); }} />
    </section>
  );
}

function Group({ group, entries, picked, toggle, now, idleDays, busy, onRestore, onDelete }: {
  group: ArchiveGroup; entries: ArchiveEntry[]; picked: ReadonlySet<string>; toggle(key: string): void; now: number; idleDays: number; busy: boolean;
  onRestore(e: ArchiveEntry): void; onDelete(p: Project): void;
}) {
  const list = useCappedList(entries, { cap: LIST_CAPS.archive, text: entryText, filterOver: Number.MAX_SAFE_INTEGER });
  if (entries.length === 0) return null;
  return (
    <section aria-label={group} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{group} <span className="tabular-nums">· {entries.length}</span></h2>
      <div className="rounded-xl border border-border bg-card">
        <ul aria-label={`Archived ${group.toLowerCase()}`}>
          {list.shown.map((e) => (
            <li key={e.key} className={rowClass} data-archive-row={e.key}>
              <input type="checkbox" className="accent-primary" aria-label={`Select ${e.title}`} checked={picked.has(e.key)} onChange={() => toggle(e.key)} />
              {e.project ? <PlaceIcon project={e.project} className="size-icon shrink-0 text-muted-foreground" /> : <MessageSquare aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{e.title}</p>
                <p className="truncate text-xs text-muted-foreground" title={e.where}>
                  {e.where} · {dateOf(e)} ({relativeAge(now - (e.archivedAt ?? e.lastAt))}) · {reasonText(e, idleDays)}
                </p>
              </div>
              {e.project && e.kind === 'project' ? (
                <Button size="sm" variant="ghost" aria-label={`Delete ${e.title}…`} onClick={() => onDelete(e.project!)}>Delete…</Button>
              ) : null}
              <Button size="sm" variant="outline" disabled={busy} aria-label={`Restore ${e.title}`} onClick={() => onRestore(e)}>Restore</Button>
            </li>
          ))}
        </ul>
        <ShowAllButton list={list} noun={group.toLowerCase()} />
      </div>
    </section>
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
