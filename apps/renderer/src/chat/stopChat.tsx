import { CHAT_STOP } from '#config';
import { useCallback, useRef } from 'react';
import { create } from 'zustand';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { Button, Dialog, toast } from '../ui';

/** ticket 232: the chat whose "Stop this chat now?" confirm is open, and why it is busy (the host's own reason words). */
export const useStopChatConfirm = create<{ pending: { sessionId: string; reason: string } | null; ask(sessionId: string, reason: string): void; close(): void }>((set) => ({
  pending: null,
  ask: (sessionId, reason) => set({ pending: { sessionId, reason } }),
  close: () => set({ pending: null }),
}));

/** ticket 232: the "What closing means" help, opened from the chat menu or ⌘K. */
export const useClosingHelp = create<{ open: boolean; show(): void; hide(): void }>((set) => ({ open: false, show: () => set({ open: true }), hide: () => set({ open: false }) }));

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * ticket 232 Stop chat: frees one chat's CLI process now and keeps the chat in the list (the next message resumes it).
 * An idle chat stops at once. A busy one (working, waiting for you, a background task, phone access, a terminal) is never
 * stopped without the same kind of question Esc asks (↵ stops, Esc keeps going): `session.release` refuses it and says why,
 * and the confirm then stops it for real (`processes.stop`, the Diagnostics Stop).
 */
export function useStopChat(): (sessionId: string) => Promise<void> {
  const client = useClient();
  const store = useIdxStore();
  return useCallback(async (sessionId) => {
    const title = (): string => { const s = store.getState().sessions[sessionId]; return s ? sessionLabel(s) : 'The chat'; };
    try {
      const r = await client.call('session.release', { sessionId });
      if (r.stopped) toast({ title: CHAT_STOP.copy.stoppedToast(title()) });
      else if (r.reason === 'not running' || r.reason === undefined) toast({ title: CHAT_STOP.copy.alreadyToast });
      else useStopChatConfirm.getState().ask(sessionId, r.reason);
    } catch (e) {
      toast({ title: CHAT_STOP.copy.failedToast, description: message(e), tone: 'error' });
    }
  }, [client, store]);
}

/** Rendered once (App): the confirm a busy chat gets, and the closing help. */
export function StopChatDialogs() {
  const client = useClient();
  const store = useIdxStore();
  const pending = useStopChatConfirm((s) => s.pending);
  const close = useStopChatConfirm((s) => s.close);
  const help = useClosingHelp();
  const stopBtn = useRef<HTMLButtonElement>(null);
  const title = useIdx((s) => (pending ? (s.sessions[pending.sessionId] ? sessionLabel(s.sessions[pending.sessionId]!) : 'The chat') : ''));
  const c = CHAT_STOP.copy;
  const stop = async () => {
    if (!pending) return;
    const { sessionId } = pending;
    close();
    try {
      await client.call('processes.stop', { sessionId });
      const s = store.getState().sessions[sessionId];
      toast({ title: c.stoppedToast(s ? sessionLabel(s) : 'The chat') });
    } catch (e) {
      toast({ title: c.failedToast, description: message(e), tone: 'error' });
    }
  };
  const k = CHAT_STOP.closing;
  return (
    <>
      <Dialog open={pending !== null} onOpenChange={(o) => { if (!o) close(); }} title={c.confirmTitle} description={pending ? `${title}. ${c.confirmWhy(pending.reason)}` : ''} initialFocusRef={stopBtn}>
        <div data-testid="stop-chat-confirm" className="flex items-center justify-end gap-2 p-4">
          <Button variant="outline" onClick={close}>{c.confirmKeep}</Button>
          <Button ref={stopBtn} onClick={() => void stop()}>{c.confirmStop}</Button>
        </div>
      </Dialog>
      <Dialog open={help.open} onOpenChange={(o) => { if (!o) help.hide(); }} title={k.title} description={k.intro}>
        <div data-testid="closing-help" className="flex flex-col gap-3 p-4 text-sm">
          <dl className="flex flex-col gap-3">
            {k.rows.map((r) => (
              <div key={r.label}>
                <dt className="font-medium text-foreground">{r.label}</dt>
                <dd className="text-muted-foreground">{r.text}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">{k.footer}</p>
          <div className="flex justify-end"><Button onClick={help.hide}>Got it</Button></div>
        </div>
      </Dialog>
    </>
  );
}
