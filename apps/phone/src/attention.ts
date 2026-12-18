import { useMemo, useSyncExternalStore } from 'react';
import { attentionLoad, failingCheckIds, inboxV2Of, type NeedsYouFacts } from '@idx/phone-core';
import { outboxVersion, readFailedSends, subscribeOutbox } from './outbox';
import { usePrs } from './ship';
import { usePhone } from './store';

/** One place that builds the facts behind the Inbox heading and the tab badge. */
export function useNeedsFacts(): NeedsYouFacts {
  const version = useSyncExternalStore(subscribeOutbox, outboxVersion);
  const conn = usePhone((s) => s.conn);
  const prs = usePrs((s) => s.byChat);
  return useMemo((): NeedsYouFacts => ({
    failingChecks: failingCheckIds(prs),
    failedSends: new Set(readFailedSends()),
    macOffline: conn === 'offline',
  }), [prs, conn, version]);
}

export function useAttentionLoad(): ReturnType<typeof attentionLoad> {
  const attention = usePhone((s) => s.attention);
  const sessions = usePhone((s) => s.sessions);
  const projects = usePhone((s) => s.projects);
  const snoozes = usePhone((s) => s.snoozes);
  const facts = useNeedsFacts();
  return useMemo(() => attentionLoad({ attention, sessions, projects, snoozes }, facts), [attention, sessions, projects, snoozes, facts]);
}

/**
 * Ticket 1827: the number on the Inbox tab counts only what the Inbox shows. Not paired: nothing. Mac not reachable with no cached card
 * to show: nothing (the Inbox says the Mac is not reachable instead of a count it cannot back up).
 */
export function useShownNeedsCount(): number {
  const conn = usePhone((s) => s.conn);
  const attention = usePhone((s) => s.attention);
  const sessions = usePhone((s) => s.sessions);
  const projects = usePhone((s) => s.projects);
  const snoozes = usePhone((s) => s.snoozes);
  const facts = useNeedsFacts();
  const count = useAttentionLoad().count;
  const shown = useMemo(() => inboxV2Of({ attention, sessions, projects, snoozes }, Date.now(), undefined, facts).needsYou.length, [attention, sessions, projects, snoozes, facts]);
  if (conn === 'unpaired') return 0;
  if (conn === 'offline' && shown === 0) return 0;
  return count;
}
