import { TURN } from '#config';
import { Flag } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdxStore } from '../store/context';
import { matchesTurnFilter, turnCounts, type TurnFilterId } from '../store/turn';
import { useTurnFilter } from './turnFilterStore';
import { useTurnEntries } from './useTurnEntries';
import { toast } from '../ui';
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
          <button key={c.id} type="button" aria-pressed={on} data-turn-choice={c.id} disabled={n === 0 && !on}
            onClick={() => set(on ? 'all' : c.id)}
            className={cn('inline-flex h-control-xs items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-sidebar-muted-foreground disabled:opacity-100',
              on ? 'bg-sidebar-row-active text-sidebar-foreground shadow-xs' : 'text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground')}>
            {c.id === 'flagged' ? <Flag aria-hidden className="size-icon-status" /> : null}
            {c.label}
            <span className="tabular-nums text-sidebar-muted-foreground">{TURN.filter.count(n)}</span>
          </button>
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

/** ticket 502: a flag's reminder shows one toast with Open chat when its time comes (or at launch, when it passed while the app was closed). */
function useTurnReminders(entries: ReturnType<typeof useTurnEntries>): void {
  const actions = useActions();
  const store = useIdxStore();
  useEffect(() => {
    const pending = entries.filter((e) => e.info.flagged && e.info.remindAt !== null && !fired.has(`${e.session.id}|${e.info.remindAt}`));
    if (pending.length === 0) return;
    const fire = (): void => {
      const now = Date.now();
      for (const e of pending) {
        const at = e.info.remindAt!;
        if (at > now || fired.has(`${e.session.id}|${at}`)) continue;
        fired.add(`${e.session.id}|${at}`);
        const s = store.getState().sessions[e.session.id];
        if (!s) continue;
        toast({ title: TURN.flag.reminderToast(sessionLabel(s)), action: { label: TURN.flag.reminderOpen, onClick: () => void actions.openChat(s.projectId, s.id) }, durationMs: TURN.flag.toastMs });
      }
    };
    fire();
    const next = Math.min(...pending.map((e) => e.info.remindAt!).filter((at) => at > Date.now()), Date.now() + TURN.flag.timerMaxMs);
    const id = window.setTimeout(() => { fire(); }, Math.min(Math.max(next - Date.now(), 0) + TURN.flag.timerSlackMs, TURN.flag.timerMaxMs));
    return () => window.clearTimeout(id);
  }, [entries, actions, store]);
}
