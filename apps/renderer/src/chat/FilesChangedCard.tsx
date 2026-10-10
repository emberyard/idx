import { FileDiff } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { Button } from '../ui';
import { projectRelative } from './paths';
import type { ChangedFile } from './timeline';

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
    <section aria-label="Changed files" className="my-3 rounded-lg bg-secondary dark:bg-input/20">
      <header className="sticky top-0 flex h-control items-center gap-2 px-3 text-xs font-medium">
        <span>{files.length === 1 ? '1 changed file' : `${files.length} changed files`}</span>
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
              <Counts add={f.add} del={f.del} />
            </>
          );
          return (
            <li key={f.path}>
              {diffAvailable ? (
                <button type="button" aria-label={`Open diff of ${rel}`} onClick={() => actions.openDiff({ sessionId, messageId, path: rel })}
                  className={`${row} rounded-md px-2 transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
                  {body}
                </button>
              ) : <div className={`${row} px-2`}>{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
