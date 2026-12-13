import { TURN } from '#config';
import { useEffect, useState } from 'react';
import { useActions, useIdxStore } from '../store/context';
import { useTurnEntries } from './useTurnEntries';
import { toast } from '../ui';
import { sessionLabel } from '../store/selectors';

/** ticket 617: with the filter row hidden (the default), the flag reminders still fire: this renders nothing and owns them. */
export function TurnReminders() {
  useTurnReminders(useTurnEntries());
  return null;
}

/** Reminders already shown in this window's life (a chat and its reminder time), so a timer never repeats a toast. */
const fired = new Set<string>();
/** Tests start from a clean history. */
export function resetTurnReminders(): void { fired.clear(); }

/** ticket 502: a flag's reminder shows one toast with Open chat when its time comes (or at launch, when it passed while the app was closed). */
function useTurnReminders(entries: ReturnType<typeof useTurnEntries>): void {
  const actions = useActions();
  const store = useIdxStore();
  // One timer can only see the reminders that are due when it fires. A later one (or one past `timerMaxMs`) is checked again then.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    let nextAt = Infinity;
    for (const e of entries) {
      const at = e.info.remindAt;
      if (!e.info.flagged || at === null) continue;
      const key = `${e.session.id}|${at}`;
      if (fired.has(key)) continue;
      if (at > now) { if (at < nextAt) nextAt = at; continue; }
      const s = store.getState().sessions[e.session.id];
      // The chat can leave between the list and the timer. Spending the reminder here would drop it when the chat returns.
      if (!s) continue;
      fired.add(key);
      toast({ title: TURN.flag.reminderToast(sessionLabel(s)), action: { label: TURN.flag.reminderOpen, onClick: () => void actions.openChat(s.projectId, s.id) }, durationMs: TURN.flag.toastMs });
    }
    if (nextAt === Infinity) return;
    const delay = Math.min(Math.max(nextAt - Date.now(), 0) + TURN.flag.timerSlackMs, TURN.flag.timerMaxMs);
    const id = window.setTimeout(() => setTick((n) => n + 1), delay);
    return () => window.clearTimeout(id);
  }, [entries, actions, store, tick]);
}
