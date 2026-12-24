import { useEffect } from 'react';
import { RunWatchEngine } from '../runwatch/RunWatchEngine';
import { UpdateCentreEngine } from '../shell/UpdateCentre';
import { FrecencyEngine } from '../sidebar/FrecencyEngine';
import { NestEngine } from '../sidebar/NestRows';
import { useAutoUnpark } from '../sidebar/park';
import { SupervisorEngine } from '../sidebar/SupervisorEngine';
import { TurnReminders } from '../sidebar/TurnFilter';
import { useClient, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { usePutAwayArchiveMigration } from '../store/putAway';

/**
 * ticket 1923: everything that watches and tells, mounted once for the window. It used to live inside the sidebar, so hiding the sidebar or
 * narrowing the window switched the alerts off.
 */
export function BackgroundEngines() {
  const client = useClient();
  const store = useIdxStore();
  // Every project's chats: the engines, the sidebar, Home and the first screen all read this one list.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  // ticket 617: a parked chat that waits on you or starts working is back in its list for good.
  useAutoUnpark();
  // ticket 737: parked chats and come-back reminders are copied into Put away once (the old flags are kept).
  usePutAwayArchiveMigration();
  return (
    <>
      <TurnReminders />
      <SupervisorEngine />
      <RunWatchEngine />
      <FrecencyEngine />
      <NestEngine />
      <UpdateCentreEngine />
    </>
  );
}
