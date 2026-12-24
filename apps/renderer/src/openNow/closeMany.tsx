import { CLOSE_MANY } from '#config';
import { useRef } from 'react';
import { preload } from '../host/preload';
import type { HostClient } from '../host/rpc';
import { useActions, useClient, useIdxStore } from '../store/context';
import { archiveMany } from '../store/putAway';
import { useOptionalTerminalRegistry } from '../terminal';
import { Button, Dialog, DialogFooter, toast } from '../ui';
import { runningTerminals } from './helpers';
import { finishedChats } from './model';
import { askPutAwayFinished, type CloseAsk, useCloseMany } from './state';

/*
 * ticket 598: close many at once. One confirm with the count, then ONE toast with Undo for the whole batch.
 *  - Terminals: closing stops what runs in them, so the confirm names how many run a command; Undo opens fresh shells in the same folder.
 *  - Chats: moved to Archive (never deleted); Undo restores them.
 *  - Browser tabs keep their own close-many (tab menu, All tabs list): their Undo restores each tab, so they need no confirm.
 *  - Close all (project menu): tabs, terminals and dev servers in one confirm. Undo brings back tabs and shells, never a stopped server.
 */

/** Ask to close these terminals (the count of those running a command is read from the host first; an unreadable one counts as idle). */
export async function askCloseTerminals(client: Pick<HostClient, 'call'>, projectId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  useCloseMany.getState().set({ kind: 'terminals', projectId, ids: [...ids], running: await runningTerminals(client, ids) });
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
      void archiveMany(client, a.ids.filter((id) => ok.has(id)), C.confirmChatsGo(a.ids.filter((id) => ok.has(id)).length));
      return;
    }
    if (a.kind === 'terminals') {
      const gone = closeTerminals(a.projectId, a.ids);
      if (gone === 0) return;
      toast({ title: C.closedTerminals(gone), action: { label: C.undo, onClick: () => { for (let i = 0; i < gone; i++) void actions.openTerminalIn(a.projectId); } } });
      return;
    }
    void closeAll(a);
  };
  const closeTerminals = (projectId: string, ids: readonly string[]): number => {
    const open = new Set((store.getState().terminals[projectId] ?? []).map((t) => t.id));
    const gone = ids.filter((id) => open.has(id));
    for (const id of gone) { actions.closeTerminal(projectId, id); registry?.dispose(id); actions.noteClosed({ kind: 'terminal', projectId }); }
    return gone.length;
  };
  const closeAll = async (a: Extract<CloseAsk, { kind: 'all' }>) => {
    for (const t of a.tabs) { preload().browser.closeTab(a.projectId, t.id); actions.noteClosed({ kind: 'browser', projectId: a.projectId, url: t.url }); }
    const shells = closeTerminals(a.projectId, a.ids);
    const stops = await Promise.all(a.servers.map(async (s) => ({ port: s.port, ok: (await preload().browser.stopDevServer(a.projectId, s.pid).catch(() => ({ ok: false }))).ok })));
    const failed = stops.filter((s) => !s.ok).map((s) => s.port);
    const stopped = stops.length - failed.length;
    const note = failed.length > 0 ? C.serversStillUp(failed) : stopped > 0 ? C.serversStayStopped : null;
    const undo = () => {
      void (async () => {
        for (const t of a.tabs) await preload().browser.openTab(a.projectId, t.url || undefined);
        for (let i = 0; i < shells; i++) await actions.openTerminalIn(a.projectId);
      })();
    };
    toast({ title: C.closedAll(a.tabs.length + shells + stopped), ...(note ? { description: note } : {}), ...(a.tabs.length + shells > 0 ? { action: { label: C.undo, onClick: undo } } : {}) });
  };
  const n = ask.ids.length;
  const title = ask.kind === 'chats' ? C.confirmChatsTitle(n) : ask.kind === 'terminals' ? C.confirmTerminalsTitle(n) : C.confirmAllTitle;
  const body = ask.kind === 'chats' ? C.confirmChatsBody : ask.kind === 'terminals' ? C.confirmTerminalsBody(ask.running)
    : C.confirmAllBody(ask.tabs.length, ask.ids.length, ask.servers.map((s) => s.port), ask.running);
  const goLabel = ask.kind === 'chats' ? C.confirmChatsGo(n) : ask.kind === 'terminals' ? C.confirmTerminalsGo(n) : C.confirmAllGo;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} initialFocusRef={go} title={title} description={body}>
      <DialogFooter data-close-many={ask.kind} data-close-many-count={ask.kind === 'all' ? n + ask.tabs.length + ask.servers.length : n}>
        <Button variant="secondary" onClick={close}>{C.cancel}</Button>
        <Button variant="primary" ref={go} onClick={confirm}>{goLabel}</Button>
      </DialogFooter>
    </Dialog>
  );
}
