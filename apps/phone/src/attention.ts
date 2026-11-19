import { useMemo, useSyncExternalStore } from 'react';
import { attentionLoad, failingCheckIds, type NeedsYouFacts } from '@idx/phone-core';
import { outboxVersion, readFailedSends, subscribeOutbox } from './outbox';
import { usePrs } from './ship';
import { usePhone } from './store';

/** One place that builds the facts behind the Inbox heading and the tab badge. */
export function useNeedsFacts(): NeedsYouFacts {
  const version = useSyncExternalStore(subscribeOutbox, outboxVersion);
  void version;
  const conn = usePhone((s) => s.conn);
  const prs = usePrs((s) => s.byChat);
  return useMemo((): NeedsYouFacts => ({
    failingChecks: failingCheckIds(prs),
    failedSends: new Set(readFailedSends()),
    macOffline: conn === 'offline',
  }), [prs, conn]);
}

export function useAttentionLoad(): ReturnType<typeof attentionLoad> {
  const attention = usePhone((s) => s.attention);
  const sessions = usePhone((s) => s.sessions);
  const projects = usePhone((s) => s.projects);
  const snoozes = usePhone((s) => s.snoozes);
  const facts = useNeedsFacts();
  return useMemo(() => attentionLoad({ attention, sessions, projects, snoozes }, facts), [attention, sessions, projects, snoozes, facts]);
}
