import { useMemo } from 'react';
import { failingCheckIds, waitingLoad, type WaitingLoad } from '@idx/phone-core';
import { usePrs } from './ship';
import { useApp } from './store';

/** Everything that waits on the person (requests, failing checks, unread replies), counted once per chat. The Inbox headline and the tab badge both read this. */
export function useWaiting(): WaitingLoad {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const prs = usePrs((x) => x.byChat);
  return useMemo(() => waitingLoad({ sessions, attention, projects, snoozes }, { failingChecks: failingCheckIds(prs) }), [sessions, attention, projects, snoozes, prs]);
}
