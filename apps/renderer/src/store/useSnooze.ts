import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { SNOOZE, type SnoozePresetId } from '#config';
import { useMemo } from 'react';
import { create } from 'zustand';
import { snoozeWakeAt, wakeWords } from '../lib/snoozeTime';
import { toast } from '../ui';
import { useClient, useIdxStore } from './context';
import { sessionLabel } from './selectors';

/** ticket 698: which chat's "Pick a time" dialog is open (one at a time, mounted once in the App). */
export const useSnoozePicker = create<{ sessionId: string | null; open(sessionId: string): void; close(): void }>((set) => ({
  sessionId: null,
  open: (sessionId) => set({ sessionId }),
  close: () => set({ sessionId: null }),
}));

export interface SnoozeOps {
  /** A menu preset (`SNOOZE.presets[].id`); "Pick a time" opens the dialog. */
  preset(sessionId: string, id: SnoozePresetId): void;
  /** A time (ms) or null = until it replies, with a toast that can undo it. */
  snoozeAt(sessionId: string, wakeAt: number | null): void;
  /** Wake now: back in the list with the New reply dot. */
  wake(sessionId: string): void;
}

/** ticket 698: what Snooze and Wake now DO, once, for every surface (header, sidebar row, palette, the "N snoozed" fold). The host keeps the result. */
export function useSnoozeOps(): SnoozeOps {
  const client = useClient();
  const store = useIdxStore();
  return useMemo<SnoozeOps>(() => {
    const snoozeAt = (sessionId: string, wakeAt: number | null): void => {
      const s = store.getState().sessions[sessionId];
      const previous = store.getState().snoozes[sessionId];
      void client.call('snooze.set', { sessionId, wakeAt }).then(() => {
        toast({
          title: SNOOZE.copy.snoozed(s ? sessionLabel(s) : '', wakeWords(wakeAt, Date.now())),
          action: {
            label: SNOOZE.copy.undo,
            // Undo puts the chat back where it was: its earlier snooze, or no snooze, and never the New reply dot.
            onClick: () => { void (previous ? client.call('snooze.set', { sessionId, wakeAt: previous.wakeAt }) : client.call('snooze.wake', { sessionId, quiet: true })).catch(() => undefined); },
          },
        });
      }).catch((e: unknown) => { failToast(FAIL_TITLE.snooze, e); });
    };
    return {
      snoozeAt,
      preset: (sessionId, id) => {
        const at = snoozeWakeAt(id, Date.now());
        if (at === 'pick') useSnoozePicker.getState().open(sessionId);
        else snoozeAt(sessionId, at);
      },
      wake: (sessionId) => { void client.call('snooze.wake', { sessionId }).catch(() => undefined); },
    };
  }, [client, store]);
}
