import { CHANGED_FILES, DETAILS, FILE_OPEN } from '#config';
import { FileDiff, PanelRight } from 'lucide-react';
import { OpenChip } from '../details/OpenChip';
import { useActions, useIdx } from '../store/context';
import { Button } from '../ui';
import { isInsideProject, projectRelative } from './paths';
import type { ChangedFile } from './timeline';
import { plural } from '../lib/format';

function Counts({ add, del }: { add: number; del: number }) {
  return (
    <>
      <span className="text-success-foreground tabular-nums">+{add}</span>
      <span className="text-error-foreground tabular-nums">−{del}</span>
    </>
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
  const row = 'flex h-control-xs w-full items-center gap-2 font-mono text-2xs';
  return (
    <section aria-label="Changed files" className="transcript-card border-border bg-card">
      <header className="sticky top-0 flex h-control items-center gap-2 px-3 text-xs font-medium">
        <span>{plural(files.length, 'changed file')}</span>
        <Counts add={add} del={del} />
        {diffAvailable ? (
          <Button size="xs" variant="outline" className="ml-auto" onClick={() => actions.openDiff({ sessionId, messageId })}>
            <FileDiff /> Open diff
          </Button>
        ) : null}
      </header>
      <ul className="px-1 pb-2">
        {files.map((f) => {
          const rel = projectRelative(root, f.path);
          const body = (
            <>
              <span className="min-w-0 flex-1 truncate text-left" title={rel}>{rel}</span>
              {root && !isInsideProject(root, f.path) ? <span data-outside className="shrink-0 rounded-sm bg-muted px-1 font-sans text-2xs text-muted-foreground">{CHANGED_FILES.outside}</span> : null}
              <Counts add={f.add} del={f.del} />
            </>
          );
          return (
            <li key={f.path} className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
              {diffAvailable ? (
                <button type="button" aria-label={`Open diff of ${rel}`} onClick={() => actions.openDiff({ sessionId, messageId, path: rel })}
                  className={`${row} rounded-md px-2 transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
                  {body}
                </button>
              ) : <div className={`${row} px-2`}>{body}</div>}
              </div>
              <OpenChip item={{ kind: 'file', id: f.path }} label={FILE_OPEN.copy.chipTitle(rel)}><PanelRight aria-hidden />{DETAILS.copy.open}</OpenChip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
