import { plainError } from '../lib/plainError';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { Button, Dialog, Textarea } from '../ui';

const S = WORKTREE_TASK.seed;

/** The project's list of ignored files a copy brings in, opened from the project's ⋯ menu. Saving writes the file in the project. */
export function CopyIncludeDialog({ projectId, onClose }: { projectId: string; onClose(): void }) {
  const client = useClient();
  const [text, setText] = useState('');
  // Nothing is saved over the project's file before its list has been read.
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void client.call('worktree.includeGet', { projectId }).then((r) => { setText(r.text); setLoaded(true); }, (e: unknown) => setError(plainError(e, S.badPattern)));
  }, [client, projectId]);
  const save = (): void => {
    setError('');
    void client.call('worktree.includeSet', { projectId, text }).then(onClose, (e: unknown) => setError(plainError(e, S.badPattern)));
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={S.includeTitle} description={S.includeHelp}>
      <div className="flex flex-col gap-3 px-4 pb-4">
        {error ? <p role="alert" className="text-sm text-error-foreground">{error}</p> : null}
        <Textarea value={text} rows={6} spellCheck={false} placeholder={S.includePlaceholder} aria-label={S.includeTitle} onChange={(e) => setText(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{WORKTREE_TASK.copy.cancel}</Button>
          <Button variant="primary" data-copy-include-save disabled={!loaded} onClick={save}>{S.includeSave}</Button>
        </div>
      </div>
    </Dialog>
  );
}
