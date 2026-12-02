import { OBSERVER } from '#config';
import { useMemo } from 'react';
import { usePrefs } from '../theme/prefs';
import { useIdxStore } from './context';
import { measuredCost } from './observer';
import { parseExpectations, pruneSnoozes, type Expectation } from './observerPrefs';

/** ticket 514: what the person says to the Observer about one chat: snooze its alerts, say what to expect of it, or take either back. */
export function useObserverMarks(): {
  snooze(sessionId: string, id: string): void;
  clearSnooze(sessionId: string): void;
  expect(sessionId: string, what: { minutes: number } | { usd: number }): void;
  clearExpect(sessionId: string): void;
} {
  const store = useIdxStore();
  return useMemo(() => ({
    snooze: (sessionId, id) => {
      const choice = OBSERVER.snooze.find((x) => x.id === id);
      if (!choice) return;
      const now = Date.now();
      const { observerSnooze, update } = usePrefs.getState();
      update({ observerSnooze: pruneSnoozes({ ...observerSnooze, [sessionId]: now + choice.ms }, now) });
    },
    clearSnooze: (sessionId) => {
      const { observerSnooze, update } = usePrefs.getState();
      const { [sessionId]: _gone, ...rest } = observerSnooze;
      update({ observerSnooze: rest });
    },
    expect: (sessionId, what) => {
      const { observerExpect, update } = usePrefs.getState();
      const e: Expectation = { at: Date.now(), ...('minutes' in what ? { minutes: what.minutes } : { usd: what.usd }), baseUsd: measuredCost(store.getState().messages[sessionId], store.getState().sessions[sessionId]?.kind) };
      update({ observerExpect: parseExpectations({ ...observerExpect, [sessionId]: e }) });
    },
    clearExpect: (sessionId) => {
      const { observerExpect, update } = usePrefs.getState();
      const { [sessionId]: _gone, ...rest } = observerExpect;
      update({ observerExpect: rest });
    },
  }), [store]);
}
