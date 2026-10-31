import { CLOSE_MANY, PUT_AWAY, SNOOZE, type SnoozePresetId } from '#config';
import { useEffect, useMemo } from 'react';
import { snoozeWakeAt, wakeWords } from '../lib/snoozeTime';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui';
import type { HostClient } from '../host/rpc';
import { closeHelpersFor } from '../openNow/helpers';
import { useClient, useIdx, useIdxStore } from './context';
import { useSimpler } from './labs';
import { sessionLabel } from './selectors';
import type { IdxState } from './store';
import { useSnoozePicker } from './useSnooze';

/*
 * ticket 737 (Labs ▸ Simpler layout): Put away / Bring back, the one way to take a chat out of the list and get it back. It IS the snooze
 * engine (host `chat_snoozes`, ticket 698): plain Put away = until it replies; a preset or Pick a time = until then. Bring back wakes it
 * quietly and also clears an older build's park flag and come-back flag, so the chat is listed again whichever way it was put away.
 */

export interface PutAwayOps {
  /** A `PUT_AWAY.presets` id; Pick a time opens the dialog. */
  preset(sessionId: string, id: SnoozePresetId): void;
  /** A time (ms) or null = until it replies, with a toast that can undo it. */
  at(sessionId: string, wakeAt: number | null): void;
  bringBack(sessionId: string): void;
}

/** What Bring back clears besides the snooze row: the old park flag (ticket 617) and the come-back flag (ticket 502), kept locally. */
function clearLocalFlags(sessionId: string): void {
  const { parked, turnMarks, update } = usePrefs.getState();
  const patch: { parked?: Record<string, number>; turnMarks?: typeof turnMarks } = {};
  if (parked[sessionId] !== undefined) { const next = { ...parked }; delete next[sessionId]; patch.parked = next; }
  const mark = turnMarks[sessionId];
  if (mark?.flagAt !== undefined) { const next = { ...turnMarks }; const { flagAt: _f, remindAt: _r, ...rest } = mark; if (Object.keys(rest).length > 0) next[sessionId] = rest; else delete next[sessionId]; patch.turnMarks = next; }
  if (Object.keys(patch).length > 0) update(patch);
}

export function usePutAwayOps(): PutAwayOps {
  const client = useClient();
  const store = useIdxStore();
  return useMemo<PutAwayOps>(() => {
    const at = (sessionId: string, wakeAt: number | null): void => {
      const s = store.getState().sessions[sessionId];
      const previous = store.getState().snoozes[sessionId];
      const when = wakeAt === null ? PUT_AWAY.copy.untilReply : wakeWords(wakeAt, Date.now());
      void client.call('snooze.set', { sessionId, wakeAt }).then(async () => {
        // ticket 598: pages the app opened for this chat close with it (Labs switch); Undo opens them again.
        const helpers = await closeHelpersFor(sessionId).catch(() => null);
        toast({
          title: PUT_AWAY.copy.putAway(s ? sessionLabel(s) : '', when),
          ...(helpers ? { description: CLOSE_MANY.copy.helperClosed(helpers.count) } : {}),
          action: {
            label: PUT_AWAY.copy.undo,
            onClick: () => { helpers?.undo(); void (previous ? client.call('snooze.set', { sessionId, wakeAt: previous.wakeAt }) : client.call('snooze.wake', { sessionId, quiet: true })).catch(() => undefined); },
          },
        });
      }).catch((e: unknown) => { toast({ title: e instanceof Error ? e.message : String(e) }); });
    };
    return {
      at,
      preset: (sessionId, id) => {
        const w = snoozeWakeAt(id, Date.now());
        if (w === 'pick') useSnoozePicker.getState().open(sessionId);
        else at(sessionId, w);
      },
      bringBack: (sessionId) => {
        clearLocalFlags(sessionId);
        if (store.getState().snoozes[sessionId]) void client.call('snooze.wake', { sessionId, quiet: true }).catch(() => undefined);
      },
    };
  }, [client, store]);
}

/** Put many chats away at once (the bulk dialog, auto put-away), one toast with Undo for all of them. */
export async function putAwayMany(client: Pick<HostClient, 'call'>, ids: readonly string[], title: string): Promise<void> {
  const done: string[] = [];
  for (const id of ids) {
    try { await client.call('snooze.set', { sessionId: id, wakeAt: null }); done.push(id); } catch { /* gone or archived meanwhile: skip */ }
  }
  if (done.length === 0) return;
  // ticket 598: pages the app opened for these chats close with them; one Undo brings back both.
  const helpers = (await Promise.all(done.map((id) => closeHelpersFor(id).catch(() => null)))).filter((h): h is NonNullable<typeof h> => h !== null);
  const closedPages = helpers.reduce((n, h) => n + h.count, 0);
  toast({ title, ...(closedPages > 0 ? { description: CLOSE_MANY.copy.helperClosed(closedPages) } : {}), action: { label: PUT_AWAY.copy.undo, onClick: () => { for (const h of helpers) h.undo(); for (const id of done) void client.call('snooze.wake', { sessionId: id, quiet: true }).catch(() => undefined); } } });
}

/**
 * What the one-time copy into Put away does, pure: every parked chat that is still here and not snoozed becomes "until it replies"; every
 * come-back reminder still in the future becomes "until that time". A flag without a future reminder stays as it is (the chat stays listed).
 */
export function migrationPlan(st: Pick<IdxState, 'sessions' | 'snoozes'>, parked: Readonly<Record<string, number>>, marks: Readonly<Record<string, { flagAt?: number; remindAt?: number }>>, now: number): Array<{ sessionId: string; wakeAt: number | null }> {
  const out = new Map<string, number | null>();
  const live = (id: string) => { const s = st.sessions[id]; return s !== undefined && !s.archived && st.snoozes[id] === undefined; };
  for (const id of Object.keys(parked)) if (live(id)) out.set(id, null);
  for (const [id, m] of Object.entries(marks)) {
    if (m.flagAt === undefined || m.remindAt === undefined || m.remindAt < now + SNOOZE.minLeadMs || !live(id)) continue;
    if (!out.has(id)) out.set(id, m.remindAt);
  }
  return [...out].map(([sessionId, wakeAt]) => ({ sessionId, wakeAt }));
}

let migrating = false;
/**
 * One per window (the sidebar): with Simpler layout on, copy parked chats and come-back reminders into Put away once, after the chats are
 * loaded. The old flags are kept (turning Simpler layout off shows them as before); `prefs.putAwayMigrated` makes it run once per Mac.
 */
export function usePutAwayMigration(): void {
  const simpler = useSimpler();
  const client = useClient();
  const store = useIdxStore();
  const loaded = useIdx((s) => s.recentLoad.status === 'ready');
  const done = usePrefs((p) => p.putAwayMigrated !== null);
  useEffect(() => {
    if (!simpler || !loaded || done || migrating) return;
    migrating = true;
    const { parked, turnMarks } = usePrefs.getState();
    const plan = migrationPlan(store.getState(), parked, turnMarks, Date.now());
    void (async () => {
      for (const p of plan) { try { await client.call('snooze.set', { sessionId: p.sessionId, wakeAt: p.wakeAt }); } catch { /* skip: kept in the old flags */ } }
      usePrefs.getState().update({ putAwayMigrated: Date.now() });
      migrating = false;
    })();
  }, [simpler, loaded, done, client, store]);
}
