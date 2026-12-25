import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { CLOSE_MANY, PUT_AWAY, type SnoozePresetId } from '#config';
import { useEffect, useMemo } from 'react';
import { snoozeWakeAt, wakeWords } from '../lib/snoozeTime';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui';
import type { HostClient } from '../host/rpc';
import { closeHelpersFor } from '../openNow/helpers';
import { useActions, useClient, useIdx, useIdxStore } from './context';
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
      }).catch((e: unknown) => { failToast(FAIL_TITLE.putAway, e); });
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

/** Move many chats into Archive at once (the bulk dialog, auto-archive), one toast with Undo for all of them. Returns the ids that were archived. */
export async function archiveMany(client: Pick<HostClient, 'call'>, ids: readonly string[], title: string): Promise<string[]> {
  const done: string[] = [];
  for (const id of ids) {
    try { await client.call('session.archive', { sessionId: id }); done.push(id); } catch { /* gone or archived meanwhile: skip */ }
  }
  if (done.length === 0) return done;
  // Pages the app opened for these chats close with them; one Undo restores both.
  const helpers = (await Promise.all(done.map((id) => closeHelpersFor(id).catch(() => null)))).filter((h): h is NonNullable<typeof h> => h !== null);
  const closedPages = helpers.reduce((n, h) => n + h.count, 0);
  toast({ title, ...(closedPages > 0 ? { description: CLOSE_MANY.copy.helperClosed(closedPages) } : {}), action: { label: PUT_AWAY.copy.undo, onClick: () => { for (const h of helpers) h.undo(); for (const id of done) void client.call('session.unarchive', { sessionId: id }).catch(() => undefined); } } });
  return done;
}

/**
 * What the one-time move into Archive takes, pure: every chat that is put away (snoozed, until it replies or until a time) or parked by an older
 * build, unless this window KNOWS it is archived already (an archived chat is never touched, so it can never come back into view). A chat this
 * window has not loaded (another project, an older page) is still taken: the host archives it by id. Skipping it would leave it snoozed with
 * no fold to find it in, which is the one way to lose a chat. Come-back flags alone keep the chat listed, so they are not touched. Every id
 * returned is archived or, if archiving fails, handed back to the list (see `usePutAwayArchiveMigration`).
 */
export function archiveMigrationPlan(st: Pick<IdxState, 'sessions'> & { snoozes: Readonly<Record<string, unknown>> }, parked: Readonly<Record<string, number>>): string[] {
  const out = new Set<string>();
  const take = (id: string) => { if (st.sessions[id]?.archived !== true) out.add(id); };
  for (const id of Object.keys(st.snoozes)) take(id);
  for (const id of Object.keys(parked)) take(id);
  return [...out];
}

let migrating = false;
/**
 * One per window (the sidebar), once per Mac (`prefs.putAwayArchived`): chats an older build put away or parked move into Archive, so
 * Archive is the one way out of view. A chat that cannot be archived is brought back to the list, never hidden. One notice says how many moved.
 */
export function usePutAwayArchiveMigration(): void {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const loaded = useIdx((s) => s.recentLoad.status === 'ready');
  const done = usePrefs((p) => p.putAwayArchived !== null);
  useEffect(() => {
    if (!loaded || done || migrating) return;
    migrating = true;
    void (async () => {
      // The host's snooze list is the truth, not this window's copy (which is empty when the boot read failed). If the host cannot answer,
      // nothing is marked done: the move runs again on the next launch, so a put-away chat is never left hidden.
      let snoozes: Record<string, true>;
      try {
        snoozes = Object.fromEntries((await client.call('snooze.list', {})).map((z) => [z.sessionId, true as const]));
      } catch {
        migrating = false;
        return;
      }
      const ids = archiveMigrationPlan({ sessions: store.getState().sessions, snoozes }, usePrefs.getState().parked);
      const moved: string[] = [];
      for (const id of ids) {
        try {
          await client.call('session.archive', { sessionId: id });
          moved.push(id);
          if (snoozes[id]) await client.call('snooze.wake', { sessionId: id, quiet: true }).catch(() => undefined);
        } catch {
          // Not archived: it must stay visible, so its put-away state is cleared and it is listed again.
          if (snoozes[id]) await client.call('snooze.wake', { sessionId: id, quiet: true }).catch(() => undefined);
        }
      }
      const { parked, update } = usePrefs.getState();
      const left = { ...parked };
      for (const id of ids) delete left[id];
      update({ parked: left, putAwayArchived: Date.now() });
      if (moved.length > 0) toast({ title: CLOSE_MANY.copy.migrated(moved.length), action: { label: CLOSE_MANY.copy.viewArchive, onClick: () => actions.openArchive() } });
      migrating = false;
    })();
  }, [loaded, done, client, store, actions]);
}
