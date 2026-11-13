import { OBSERVER } from '#config';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { useClient, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { wakeMark, type Finding } from '../store/observer';
import { findingKey, observeAll } from '../store/observerAll';
import { useObserverStore } from '../store/observerStore';
import { placeOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';

/** Which findings already raised an OS alert, and when each chat last did (module level: one window, one history). */
const alerted = new Set<string>();
const lastAlertAt = new Map<string, number>();

/** Tests start from a clean history. */
export function resetObserverAlerts(): void { alerted.clear(); lastAlertAt.clear(); }

/**
 * ticket 514: runs the Observer rules for this window: on a timer, and shortly after the store or the settings change. It writes the
 * result to `useObserverStore` and, for Stuck and Failing only, uses the existing local notification path (the one a limit-reset reminder
 * uses; click opens the chat) when the person is not looking at that chat, once per chat per `OBSERVER.alertCooldownMs`, and only if
 * "Notify when a chat needs me" is on. Renders nothing.
 */
export function ObserverEngine(): null {
  const store = useIdxStore();
  const client = useClient();
  useEffect(() => {
    let awake = 0;
    let lastTick: number | null = null;
    let timer: number | undefined;
    const alertFor = (f: Finding): void => {
      const key = findingKey(f);
      if (alerted.has(key) || !OBSERVER.rules[f.rule].alerts) return;
      const now = Date.now();
      const st = store.getState();
      const s = st.sessions[f.sessionId];
      if (!s) return;
      if (now - (lastAlertAt.get(f.sessionId) ?? 0) < OBSERVER.alertCooldownMs) return;
      // Looking at this chat, or still inside the cooldown, must not spend the finding: it alerts once you leave, or once the cooldown ends.
      if (document.hasFocus() && selectActiveSessionId(st) === f.sessionId) return;
      alerted.add(key);
      lastAlertAt.set(f.sessionId, now);
      void client.call('settings.get', {}).then((set) => {
        if (set.notifyAttention === false) return;
        void preload().setReminder({
          key: `observer:${f.sessionId}`, at: Date.now() + OBSERVER.alertDelayMs, title: placeOf(st.projects[s.projectId]),
          body: `${sessionLabel(s)}: ${OBSERVER.copy.alertTitle[f.rule] ?? OBSERVER.rules[f.rule].word}`, projectId: s.projectId, sessionId: s.id,
        });
      }, () => undefined);
    };
    const run = (): void => {
      timer = undefined;
      const now = Date.now();
      awake = wakeMark(lastTick, now, awake);
      lastTick = now;
      const p = usePrefs.getState();
      const found = observeAll(store.getState(), p, now, awake, lastSignal);
      useObserverStore.getState().set(found);
      for (const list of found.values()) for (const f of list) alertFor(f);
    };
    const soon = (): void => { if (timer === undefined) timer = window.setTimeout(run, OBSERVER.settleMs); };
    run();
    const unStore = store.subscribe(soon);
    const unPrefs = usePrefs.subscribe(soon);
    const every = window.setInterval(run, OBSERVER.tickMs);
    return () => { unStore(); unPrefs(); window.clearInterval(every); if (timer !== undefined) window.clearTimeout(timer); };
  }, [store, client]);
  return null;
}
