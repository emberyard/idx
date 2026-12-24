import { ARCHIVE_PAGE, DANGER_DIALOGS, PROJECTS_PAGE, RENDERER } from '#config';
import { folderShown } from '@idx/protocol/config';
import { Ellipsis } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { type ArchiveData, useArchiveOps } from '../archive/useArchive';
import { type ArchiveEntry, canDelete, matchesArchive, reasonText } from '../archive/entries';
import { compactTime, plainWhen } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon } from '../shell/PlaceIcon';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isSandbox, projectLabel } from '../store/selectors';
import { Button, Dialog, DialogFooter, Fold, IconButton, TextLink, Tooltip, TruncatePath } from '../ui';
import { DropdownMenu } from '../ui/DropdownMenu';

/**
 * ticket 1946: archived projects and sandboxes, folded at the foot of Projects (they had a tab; archived chats are in All chats). Restore puts one back;
 * Delete… (in the row's ⋯ menu, after a confirm) is the only way anything is deleted. ticket 655: chats are never deleted.
 */
export function ArchivedProjects({ data, query }: { data: ArchiveData | null; /** ticket 1950: the page's search; it narrows the fold and opens it. */ query: string }) {
  const actions = useActions();
  const ops = useArchiveOps();
  const store = useIdxStore();
  const open = useIdx((s) => s.archivedProjectsOpen);
  const now = useNow(RENDERER.ageTickMs);
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const entries = (data?.entries ?? []).filter((e) => e.kind === 'project' && e.group !== 'Chats' && matchesArchive(e, query));
  const searching = query.trim() !== '';
  const idleDays = data?.idleDays ?? 0;
  if (entries.length === 0) return null;
  const restore = async (e: ArchiveEntry) => { setBusy(true); await ops.restore([e]); setBusy(false); };
  return (
    <div data-testid="projects-archived" className="shrink-0">
      <Fold label={PROJECTS_PAGE.archivedFold(entries.length)} memory={{ value: searching || open, set: (v) => store.setState({ archivedProjectsOpen: v }) }}>
        <p className="py-1 type-meta text-muted-foreground" data-testid="projects-archive-rule">
          {PROJECTS_PAGE.archivedNote} {idleDays > 0 ? PROJECTS_PAGE.archivedRule(idleDays) : PROJECTS_PAGE.archivedRuleOff}{' \u00b7 '}
          <TextLink data-testid="projects-archive-rule-change" onClick={() => actions.openSettings('data', { reveal: { key: 'sandboxCleanupDays' } })}>{PROJECTS_PAGE.archivedRuleChange}</TextLink>
        </p>
        <ul className="max-h-64 overflow-y-auto">
          {entries.map((e) => (
            <li key={e.key} data-archive-row={e.key} className="flex min-h-row-slim items-center gap-3 border-b border-border py-1 last:border-b-0">
              {e.project ? <PlaceIcon project={e.project} className="size-icon shrink-0 text-muted-foreground" /> : null}
              <Tooltip bare label={e.title}><span className="max-w-1/3 shrink-0 truncate type-ui font-medium">{e.title}</span></Tooltip>
              <Tooltip bare label={e.where}><span className="min-w-0 flex-1 truncate type-meta text-muted-foreground">{e.where}</span></Tooltip>
              <Tooltip bare label={`${reasonText(e, idleDays)} \u00b7 ${plainWhen(e.archivedAt ?? e.lastAt)}`}><span className="shrink-0 type-meta tabular-nums text-muted-foreground">{compactTime(e.archivedAt ?? e.lastAt, now)}</span></Tooltip>
              <Button size="sm" variant="secondary" disabled={busy} aria-label={`${PROJECTS_PAGE.restore} ${e.title}`} onClick={() => void restore(e)}>{PROJECTS_PAGE.restore}</Button>
              {canDelete(e) && e.project ? (
                <DropdownMenu label={ARCHIVE_PAGE.menuLabel(e.title)} align="end"
                  entries={[{ kind: 'item', id: 'delete', label: ARCHIVE_PAGE.delete, destructive: true, onSelect: () => setDeleting(e.project!) }]}
                  trigger={(p) => <IconButton {...p} label={ARCHIVE_PAGE.menuLabel(e.title)} size="sm" variant="quiet"><Ellipsis /></IconButton>} />
              ) : null}
            </li>
          ))}
        </ul>
      </Fold>
      <DeleteProjectDialog project={deleting} onCancel={() => setDeleting(null)} onConfirm={(p) => { setDeleting(null); void ops.remove(p); }} />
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
