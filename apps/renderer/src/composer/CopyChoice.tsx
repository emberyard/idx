import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { Segmented } from '../ui';
import { setPendingCopyChoice } from './copyChoiceMemory';

const C = WORKTREE_TASK.choice;

/** Where a new chat works. The host keeps the choice for this project. Unset stays today's default. */
export function CopyChoice({ projectId }: { projectId: string }) {
  const client = useClient();
  const [mode, setMode] = useState<'copy' | 'folder' | null>(null);
  useEffect(() => {
    let live = true;
    void client.call('worktree.choiceGet', { projectId }).then((r) => {
      if (!live || (r?.mode !== 'copy' && r?.mode !== 'folder')) return;
      setMode(r.mode);
      setPendingCopyChoice(projectId, r.mode);
    }, () => undefined);
    return () => { live = false; };
  }, [client, projectId]);
  if (!mode) return null;
  return (
    <div className="min-w-0 px-3.5 pb-1" data-copy-choice>
      <Segmented
        size="xs"
        label={C.label}
        value={mode}
        options={[
          { value: 'folder', label: C.folder, hint: C.folderHint },
          { value: 'copy', label: C.copy, hint: C.copyHint },
        ]}
        onValueChange={(v) => {
          setMode(v);
          setPendingCopyChoice(projectId, v);
          void client.call('worktree.choiceSet', { projectId, mode: v }).catch(() => undefined);
        }}
      />
    </div>
  );
}
