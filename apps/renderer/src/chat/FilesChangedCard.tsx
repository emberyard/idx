import { FileDiff } from 'lucide-react';
import { useActions } from '../store/context';
import { Button } from '../ui';
import type { ChangedFile } from './timeline';

export function FilesChangedCard({ sessionId, messageId, files }: { sessionId: string; messageId: string; files: ChangedFile[] }) {
  const actions = useActions();
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  return (
    <section aria-label="Changed files" className="my-3 rounded-lg bg-secondary dark:bg-input/20">
      <header className="sticky top-0 flex h-control items-center gap-2 px-3 text-xs font-medium">
        <span>{files.length === 1 ? '1 changed file' : `${files.length} changed files`}</span>
        <span className="text-success-foreground tabular-nums">+{add}</span>
        <span className="text-error-foreground tabular-nums">−{del}</span>
        <Button size="xs" variant="outline" className="ml-auto" onClick={() => actions.openDiff({ sessionId, messageId })}>
          <FileDiff /> Open diff
        </Button>
      </header>
      <ul className="px-3 pb-2">
        {files.map((f) => (
          <li key={f.path} className="flex h-control-xs items-center gap-2 font-mono text-2xs">
            <span className="min-w-0 flex-1 truncate">{f.path}</span>
            <span className="text-success-foreground tabular-nums">+{f.add}</span>
            <span className="text-error-foreground tabular-nums">−{f.del}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
