import { PROJECT_CLOSE } from '#config';
import { useRef } from 'react';
import { create } from 'zustand';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, Tooltip } from '../ui';

/** ticket 415: the project whose "Close project?" question is open, and the chats that are working or waiting for you in it. */
export const useCloseConfirm = create<{ pending: { projectId: string; chats: string[] } | null; ask(projectId: string, chats: string[]): void; close(): void }>((set) => ({
  pending: null,
  ask: (projectId, chats) => set({ pending: { projectId, chats } }),
  close: () => set({ pending: null }),
}));

/** Rendered once (App). Cancel ("Keep open") is the default button; the chats keep running either way and nothing is deleted. */
export function CloseProjectDialog() {
  const actions = useActions();
  const pending = useCloseConfirm((s) => s.pending);
  const close = useCloseConfirm((s) => s.close);
  const name = useIdx((s) => (pending && s.projects[pending.projectId] ? projectLabel(s.projects[pending.projectId]!) : 'project'));
  const keep = useRef<HTMLButtonElement>(null);
  const c = PROJECT_CLOSE.copy;
  return (
    <Dialog open={pending !== null} onOpenChange={(o) => { if (!o) close(); }} title={c.confirmTitle(name)} description={pending ? c.confirmBody(pending.chats.length) : ''} initialFocusRef={keep}>
      <div data-testid="close-project-confirm" className="flex flex-col gap-3 p-4">
        <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-sm text-muted-foreground">
          {(pending?.chats ?? []).map((t, i) => <Tooltip key={`${i}-${t}`} bare label={t}><li className="truncate">{t}</li></Tooltip>)}
        </ul>
        <div className="flex items-center justify-end gap-2">
          <Button ref={keep} variant="secondary" onClick={close}>{c.confirmKeep}</Button>
          <Button variant="secondary" onClick={() => { if (pending) { const id = pending.projectId; close(); actions.closeProjectNow(id); } }}>{c.confirmClose}</Button>
        </div>
      </div>
    </Dialog>
  );
}
