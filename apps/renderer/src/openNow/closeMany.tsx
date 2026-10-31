import { CLOSE_MANY } from '#config';
import { useRef } from 'react';
import type { HostClient } from '../host/rpc';
import { useActions, useClient, useIdxStore } from '../store/context';
import { putAwayMany } from '../store/putAway';
import { useOptionalTerminalRegistry } from '../terminal';
import { Button, Dialog, toast } from '../ui';
import { finishedChats } from './model';
import { askPutAwayFinished, useCloseMany } from './state';

/*
 * ticket 598: close many at once. One confirm with the count, then ONE toast with Undo for the whole batch.
 *  - Terminals: closing stops what runs in them, so the confirm names how many run a command; Undo opens fresh shells in the same folder.
 *  - Chats: Put away (the snooze engine), never deleted or archived; Undo brings them back.
 *  - Browser tabs keep their own close-many (tab menu, All tabs list): their Undo restores each tab, so they need no confirm.
 */

/** Ask to close these terminals (the count of those running a command is read from the host first; an unreadable one counts as idle). */
export async function askCloseTerminals(client: Pick<HostClient, 'call'>, projectId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const answers = await Promise.all(ids.map((terminalId) => client.call('terminal.foreground', { terminalId }).then((r) => !!r?.command, () => false)));
  useCloseMany.getState().set({ kind: 'terminals', projectId, ids: [...ids], running: answers.filter(Boolean).length });
}

export { askPutAwayFinished };

export function CloseManyDialog() {
  const { ask, set } = useCloseMany();
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const registry = useOptionalTerminalRegistry();
  const go = useRef<HTMLButtonElement>(null);
  const C = CLOSE_MANY.copy;
  if (!ask) return null;
  const close = () => set(null);
  const confirm = () => {
    const a = ask;
    close();
    if (a.kind === 'chats') {
      // Re-check at the click: a chat that started working or asked something since the dialog opened is left alone.
      const ok = new Set(finishedChats(store.getState(), a.projectId).map((x) => x.id));
      void putAwayMany(client, a.ids.filter((id) => ok.has(id)), C.confirmChatsGo(a.ids.filter((id) => ok.has(id)).length));
      return;
    }
    const open = new Set((store.getState().terminals[a.projectId] ?? []).map((t) => t.id));
    const gone = a.ids.filter((id) => open.has(id));
    for (const id of gone) { actions.closeTerminal(a.projectId, id); registry?.dispose(id); actions.noteClosed({ kind: 'terminal', projectId: a.projectId }); }
    if (gone.length === 0) return;
    toast({ title: C.closedTerminals(gone.length), action: { label: C.undo, onClick: () => { for (let i = 0; i < gone.length; i++) void actions.openTerminalIn(a.projectId); } } });
  };
  const n = ask.ids.length;
  const title = ask.kind === 'chats' ? C.confirmChatsTitle(n) : C.confirmTerminalsTitle(n);
  const body = ask.kind === 'chats' ? C.confirmChatsBody : C.confirmTerminalsBody(ask.running);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} initialFocusRef={go} title={title} description={body}>
      <div className="flex items-center justify-end gap-2 p-4" data-close-many={ask.kind} data-close-many-count={n}>
        <Button variant="outline" onClick={close}>{C.cancel}</Button>
        <Button ref={go} onClick={confirm}>{ask.kind === 'chats' ? C.confirmChatsGo(n) : C.confirmTerminalsGo(n)}</Button>
      </div>
    </Dialog>
  );
}
