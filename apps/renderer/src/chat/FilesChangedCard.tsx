import { CHANGED_FILES, FILE_OPEN } from '#config';
import { FileDiff, PanelRight } from 'lucide-react';
import { OpenChip } from '../details/OpenChip';
import { fileMenu } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { useFileMenu } from '../files/useFileMenu';
import { useActions, useIdx } from '../store/context';
import { Button, FOLD_HEADER, FoldChevron, useFold } from '../ui';
import { cn } from '../lib/cn';
import { fileParts, isInsideProject, projectRelative } from './paths';
import type { ChangedFile } from './timeline';
import { plural } from '../lib/format';

function Counts({ add, del }: { add: number; del: number }) {
  return (
    <>
      <span className="text-success-foreground tabular-nums">+{add}</span>
      <span className="text-diff-del tabular-nums">−{del}</span>
    </>
  );
}

/**
 * One changed file. ticket 529: right-click gives the same file menu as everywhere else (open, editor, Reveal in Finder, copy path), with
 * "Open diff" first when the turn has one; the row's own click still opens the diff and the chip opens the file.
 */
function ChangedRow({ file: f, rel, sessionId, messageId, diffAvailable }: { file: ChangedFile; rel: string; sessionId: string; messageId: string; diffAvailable: boolean }) {
  const actions = useActions();
  const deps = useFileDeps({ chat: sessionId });
  const menu = useFileMenu<HTMLLIElement>(() => fileMenu(deps, { abs: f.path }, diffAvailable
    ? [{ kind: 'item', id: 'file-open-diff', label: 'Open diff', icon: FileDiff, onSelect: () => actions.openDiff({ sessionId, messageId, path: rel }) }] : []), rel);
  const row = 'flex h-control-xs w-full items-center gap-2 font-mono text-xs';
  // ticket 632: the file name first (it never gets cut), then its folder, dim; the whole path is the tooltip.
  const { name, dir } = fileParts(rel, CHANGED_FILES.elide);
  const body = (
    <>
      <span className="max-w-[70%] shrink-0 truncate text-left text-foreground" title={f.path}>{name}</span>
      <span data-changed-dir className="min-w-0 flex-1 truncate text-left text-muted-foreground" title={f.path}>{dir}</span>
      <Counts add={f.add} del={f.del} />
    </>
  );
  return (
    <li ref={menu.ref} data-changed-file={rel} className="group/row flex items-center gap-1" onContextMenu={menu.onContextMenu}>
      <div className="min-w-0 flex-1">
        {diffAvailable ? (
          <button type="button" aria-label={`Open diff of ${rel}`} onClick={() => actions.openDiff({ sessionId, messageId, path: rel })}
            className={`${row} rounded-md px-2 transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
            {body}
          </button>
        ) : <div className={`${row} px-2`}>{body}</div>}
      </div>
      {/* ticket 632: an icon that appears on hover or focus (same name and tooltip as before); the row's click opens the diff. */}
      <OpenChip item={{ kind: 'file', id: f.path }} label={FILE_OPEN.copy.chipTitle(rel)} className="w-control-xs px-0 opacity-0 transition-quick group-hover/row:opacity-100 focus-visible:opacity-100"><PanelRight aria-hidden /></OpenChip>
      {menu.menu}
    </li>
  );
}

/**
 * Paths read relative to the session's project. "Open diff" and the row buttons show only when the
 * host holds snapshots for the turn (`diffAvailable`); a row opens Diff on that turn, scrolled to its file.
 */
export function FilesChangedCard({ sessionId, messageId, files, diffAvailable }: { sessionId: string; messageId: string; files: ChangedFile[]; diffAvailable: boolean }) {
  const actions = useActions();
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  const isOutside = (f: ChangedFile) => root !== '' && !isInsideProject(root, f.path);
  const inside = files.filter((f) => !isOutside(f));
  const outside = files.filter(isOutside);
  const row = (f: ChangedFile) => <ChangedRow key={f.path} file={f} rel={projectRelative(root, f.path)} sessionId={sessionId} messageId={messageId} diffAvailable={diffAvailable} />;
  // ticket 926: a big turn lists the first few files and one line for the rest (remembered per chat like every fold).
  const all = useFold(`${messageId}:files`, false);
  const cap = CHANGED_FILES.shown;
  const hidden = all.open ? 0 : Math.max(0, files.length - cap);
  const shownInside = hidden ? inside.slice(0, cap) : inside;
  const shownOutside = hidden ? outside.slice(0, Math.max(0, cap - inside.length)) : outside;
  return (
    <section aria-label="Changed files" className="transcript-card border-border bg-card">
      <header className="group/files flex h-control items-center gap-2 px-3 text-xs text-muted-foreground">
        <span>{plural(files.length, 'changed file')}</span>
        <Counts add={add} del={del} />
        {diffAvailable ? (
          <Button size="xs" variant="ghost" className="ml-auto opacity-0 transition-quick group-hover/files:opacity-100 group-focus-within/files:opacity-100" onClick={() => actions.openDiff({ sessionId, messageId })}>
            <FileDiff /> Open diff
          </Button>
        ) : null}
      </header>
      <ul className="px-1 pb-2">
        {shownInside.map(row)}
        {/* ticket 632: files outside the project sit under ONE sub-header, not a badge on every row. */}
        {shownOutside.length > 0 ? <li role="presentation" data-outside className="px-2 pt-2 pb-0.5 text-2xs font-medium text-muted-foreground">{CHANGED_FILES.outside}</li> : null}
        {shownOutside.map(row)}
        {files.length > cap ? (
          <li role="presentation">
            <button {...all.buttonProps} data-files-more className={cn(FOLD_HEADER, 'h-control-xs px-2 text-xs text-muted-foreground hover:text-foreground')}>
              <FoldChevron open={all.open} />
              <span>{all.open ? CHANGED_FILES.less : CHANGED_FILES.more(files.length - cap)}</span>
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
