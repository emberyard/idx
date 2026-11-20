import { useMemo, useSyncExternalStore } from 'react';
import { attentionLoad, failingCheckIds, type NeedsYouFacts } from '@idx/phone-core';
import { phoneOutbox } from './screens/ChatV2';
import { usePrs } from './ship';
import { useApp } from './store';

export function useNeedsFacts(): NeedsYouFacts {
  const version = useSyncExternalStore((cb) => phoneOutbox.subscribe(cb), () => phoneOutbox.version());
  void version;
  const conn = useApp((x) => x.conn);
  const prs = usePrs((x) => x.byChat);
  return useMemo((): NeedsYouFacts => ({
    failingChecks: failingCheckIds(prs),
    failedSends: new Set(phoneOutbox.failed()),
    macOffline: conn === 'offline',
  }), [prs, conn]);
}

export function useAttentionCount(): number {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const facts = useNeedsFacts();
  return useMemo(() => attentionLoad({ sessions, attention, projects, snoozes }, facts).count, [sessions, attention, projects, snoozes, facts]);
}
