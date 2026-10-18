import { REMINDERS } from '@idx/protocol/config-desktop';

export interface Reminder { key: string; at: number; title: string; body: string; projectId?: string | undefined; sessionId?: string | undefined }
export interface RemindersDeps {
  notify(copy: { title: string; body: string }, onClick: () => void): void;
  focusSession(projectId: string, sessionId: string): void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/**
 * IDX-314: "notify me when my limit resets". One timer per key (setting the same key again replaces it); a reminder in the
 * past, too far ahead, or beyond the cap is refused. It lives in the running app only (it is not saved), and fires once.
 */
export function createReminders(d: RemindersDeps) {
  const now = d.now ?? Date.now;
  const setTimer = d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? ((t: unknown) => clearTimeout(t as NodeJS.Timeout));
  const pending = new Map<string, unknown>();
  const cancel = (key: string): void => {
    const t = pending.get(key);
    if (t !== undefined) { clearTimer(t); pending.delete(key); }
  };
  return {
    set(r: Reminder): boolean {
      const wait = r.at - now();
      if (!Number.isFinite(wait) || wait <= 0 || wait > REMINDERS.maxAheadMs) return false;
      if (!pending.has(r.key) && pending.size >= REMINDERS.maxPending) return false;
      cancel(r.key);
      pending.set(r.key, setTimer(() => {
        pending.delete(r.key);
        d.notify({ title: r.title, body: r.body }, () => { if (r.projectId && r.sessionId) d.focusSession(r.projectId, r.sessionId); });
      }, wait));
      return true;
    },
    cancel,
    count: (): number => pending.size,
  };
}
