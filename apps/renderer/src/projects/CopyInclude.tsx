import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { Files } from 'lucide-react';
import { useState } from 'react';
import { useClient } from '../store/context';
import { Button, Dialog, Textarea, Tooltip } from '../ui';

const S = WORKTREE_TASK.seed;

/** The project's list of ignored files a copy brings in. Saving writes the file in the project. */
export function CopyInclude({ projectId }: { projectId: string }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const show = (): void => {
    setError('');
    setOpen(true);
    void client.call('worktree.includeGet', { projectId }).then((r) => { setText(r.text); }, (e: unknown) => setError(e instanceof Error ? e.message : S.badPattern));
  };
  const save = (): void => {
    setError('');
    void client.call('worktree.includeSet', { projectId, text }).then((r) => {
      setText(r.text);
      setOpen(false);
    }, (e: unknown) => setError(e instanceof Error ? e.message : S.badPattern));
  };
  return (
    <div className="flex min-w-0 items-center gap-3 border-t border-border py-3" data-copy-include={projectId}>
      <Files aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-ui text-foreground">{S.includeTitle}</span>
        <span className="truncate type-caption text-subtle-foreground">{S.includeHelp}</span>
      </span>
      <Tooltip label={`${S.includeEdit}: ${S.includeTitle}`}>
        <Button size="sm" variant="quiet" data-copy-include-edit className="-mr-2 text-muted-foreground" onClick={show}>{S.includeEdit}</Button>
      </Tooltip>
      {open ? (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(false); }} title={S.includeTitle} description={S.includeHelp}>
          <div className="flex flex-col gap-3 px-4 pb-4">
            {error ? <p role="alert" className="text-sm text-error-foreground">{error}</p> : null}
            <Textarea value={text} rows={6} spellCheck={false} placeholder={S.includePlaceholder} aria-label={S.includeTitle} onChange={(e) => setText(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>{WORKTREE_TASK.copy.cancel}</Button>
              <Button variant="primary" data-copy-include-save onClick={save}>{S.includeSave}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
