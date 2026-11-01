import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { toast } from '../ui/Toast';
import { useClient } from '../store/context';

const C = WORKTREE_TASK.copy;

export const useSetupDialog = create<{ projectId: string | null; open(id: string): void; close(): void }>((set) => ({
  projectId: null, open: (projectId) => set({ projectId }), close: () => set({ projectId: null }),
}));

export const useRemoveCopy = create<{ sessionId: string | null; open(id: string): void; close(): void }>((set) => ({
  sessionId: null, open: (sessionId) => set({ sessionId }), close: () => set({ sessionId: null }),
}));

export function WorktreeDialogs() {
  return (
    <>
      <SetupDialog />
      <RemoveDialog />
    </>
  );
}

function SetupDialog() {
  const client = useClient();
  const { projectId, close } = useSetupDialog();
  const [command, setCommand] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    void client.call('worktree.setupGet', { projectId }).then((r) => { if (live) { setCommand(r.command); setSaved(r.command); } }).catch(() => undefined);
    return () => { live = false; };
  }, [client, projectId]);
  if (!projectId) return null;
  const save = (next: string) => {
    void client.call('worktree.setupSet', { projectId, command: next }).then((r) => { setCommand(r.command); setSaved(r.command); if (next === r.command) close(); }).catch((e: unknown) => {
      toast({ title: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={C.setupTitle} description={C.setupHelp}>
      <form className="flex flex-col gap-3 px-4 pb-4" onSubmit={(e) => { e.preventDefault(); save(command); }}>
        <input aria-label={C.setupTitle} data-setup-command value={command} placeholder={C.setupPlaceholder} maxLength={WORKTREE_TASK.commandMax}
          onChange={(e) => setCommand(e.target.value)}
          className="h-control rounded-md border border-border bg-background px-2 text-sm" />
        <div className="flex justify-between gap-2">
          <Button type="button" variant="ghost" disabled={saved === ''} onClick={() => save('')}>{C.setupReset}</Button>
          <Button type="submit">{C.setupSave}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDialog() {
  const client = useClient();
  const { sessionId, close } = useRemoveCopy();
  const [preview, setPreview] = useState<{ branch: string; dirtyLines: string[]; unpushed: string[]; unpushedNote: string; working: boolean } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!sessionId) { setPreview(null); setError(''); return; }
    let live = true;
    void client.call('worktree.preview', { id: sessionId }).then((r) => { if (live) setPreview(r); }).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [client, sessionId]);
  if (!sessionId) return null;
  const go = () => {
    void client.call('worktree.remove', { id: sessionId }).then((r) => {
      close();
      toast({
        title: C.removed, description: r.branch, durationMs: WORKTREE_TASK.undoMs,
        action: { label: C.undo, onClick: () => { void client.call('worktree.undo', { undoId: r.undoId }).then((u) => { if (!u.restored) toast({ title: C.undoFailed, tone: 'error' }); }).catch((e: unknown) => toast({ title: e instanceof Error ? e.message : C.undoFailed, tone: 'error' })); } },
      });
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={C.removeTitle} description={C.removeHelp}>
      <div className="flex flex-col gap-2 px-4 pb-4 text-sm" data-remove-copy={sessionId}>
        {error ? <p className="text-error-foreground">{error}</p> : null}
        {preview ? (
          <>
            <p data-copy-branch>{preview.branch}</p>
            {preview.working ? <p data-copy-working>{C.working}</p> : null}
            {preview.dirtyLines.length === 0 && preview.unpushed.length === 0 ? <p>{C.nothingExtra}</p> : null}
            {preview.dirtyLines.length > 0 ? (
              <div>
                <p className="text-muted-foreground">{C.uncommitted}</p>
                <ul data-copy-dirty className="font-mono text-xs">{preview.dirtyLines.map((l) => <li key={l}>{l}</li>)}</ul>
              </div>
            ) : null}
            {preview.unpushed.length > 0 ? (
              <div>
                <p className="text-muted-foreground">{C.unpushed}{preview.unpushedNote ? ` (${preview.unpushedNote})` : ''}</p>
                <ul data-copy-unpushed className="font-mono text-xs">{preview.unpushed.map((l) => <li key={l}>{l}</li>)}</ul>
              </div>
            ) : null}
          </>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>{C.cancel}</Button>
          <Button data-remove-confirm disabled={!preview || preview.working} onClick={go}>{C.removeConfirm}</Button>
        </div>
      </div>
    </Dialog>
  );
}
