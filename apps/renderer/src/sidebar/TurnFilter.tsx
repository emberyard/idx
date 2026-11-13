import { TURN } from '#config';
import { Flag } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdxStore } from '../store/context';
import { matchesTurnFilter, turnCounts, type TurnFilterId } from '../store/turn';
import { useTurnFilter } from './turnFilterStore';
import { useTurnEntries } from './useTurnEntries';
import { Chip, toast } from '../ui';
import { sessionLabel } from '../store/selectors';

const CHOICES: ReadonlyArray<{ id: Exclude<TurnFilterId, 'all'>; label: string }> = [
  { id: 'you', label: TURN.filter.you }, { id: 'ai', label: TURN.filter.ai }, { id: 'flagged', label: TURN.filter.flagged },
];

/**
 * ticket 502: "whose turn" in the sidebar: how many chats wait on you, how many the AI is working on, how many you flagged. A choice shows
 * those chats across every open project in place of the sections (see TurnList); the same choice again, or Show all chats, goes back.
 * The row is only there while it has something to say, so a quiet sidebar stays quiet. Also owns the flag reminders (one place per window).
 */
export function TurnFilter() {
  const entries = useTurnEntries();
  const { filter, set } = useTurnFilter();
  const counts = useMemo(() => turnCounts(entries), [entries]);
  useTurnReminders(entries);
  // Nothing left in the chosen view (the last chat was answered): the sections come back by themselves.
  const left = useMemo(() => entries.filter((e) => matchesTurnFilter(e.info, filter)).length, [entries, filter]);
  useEffect(() => { if (filter !== 'all' && left === 0) set('all'); }, [filter, left, set]);
  if (counts.you + counts.ai + counts.flagged === 0 && filter === 'all') return null;
  return (
    <div role="group" aria-label={TURN.filter.aria} data-turn-filter={filter} className="flex flex-wrap gap-1 px-2 pt-1.5">
      {CHOICES.map((c) => {
        const n = counts[c.id];
        const on = filter === c.id;
        return (
          <Chip key={c.id} variant="filter" size="sm" label={`${c.label} ${TURN.filter.count(n)}`} selected={on} disabled={n === 0 && !on}
            onClick={() => set(on ? 'all' : c.id)} testId={`turn-choice-${c.id}`} icon={c.id === 'flagged' ? <Flag aria-hidden /> : undefined} />
        );
      })}
    </div>
  );
}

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
