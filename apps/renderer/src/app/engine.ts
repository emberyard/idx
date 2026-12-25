import { RENDERER } from '#config';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isConnectionClosed, isTimedOut } from '../host/client';
import type { ConnectionStatus } from '../host/rpc';
import { useReconnectNotice } from './useReconnectNotice';

/**
 * ticket 2019: whether the background service can be talked to, as this window sees it. `silent`: the socket is open and pings go
 * unanswered (a frozen or busy process); `closed`: the socket has been down past the quiet reconnect. Nothing is restarted from here
 * (the app's watchdog does that) and nothing is sent again by itself.
 */
export type EngineDown = 'silent' | 'closed' | null;
export const useEngine = create<{ down: EngineDown; /** The message boxes on screen, oldest first: the first one says the line. */ boxes: readonly string[] }>(() => ({ down: null, boxes: [] }));

let droppedAt = 0;
/** Did this window see the service drop just before `at`? Then its line has said what a failure notice would. */
export const droppedSince = (at: number): boolean => useEngine.getState().down !== null || droppedAt >= at - RENDERER.engine.saidWithinMs;

/** One per window: pings while connected and keeps `useEngine` true to it. */
export function useEngineWatch(connection: ConnectionStatus, ping: () => Promise<unknown>): void {
  const closed = useReconnectNotice(connection);
  useEffect(() => {
    if (connection === 'closed') droppedAt = Date.now();
    if (connection !== 'open') return;
    let alive = true;
    let asking = false;
    let missingSince: number | null = null;
    let askedAt = 0;
    let tickedAt = Date.now();
    const answered = (): void => {
      missingSince = null;
      if (alive && useEngine.getState().down === 'silent') useEngine.setState({ down: null });
    };
    const tick = (): void => {
      const now = Date.now();
      // The window itself was asleep or held: that silence is not the service's.
      if (now - tickedAt > RENDERER.engine.silentMs) missingSince = missingSince === null ? null : now;
      tickedAt = now;
      if (!asking && now - askedAt >= RENDERER.engine.pingMs) {
        asking = true;
        askedAt = now;
        missingSince ??= now;
        void ping().then(answered, (e: unknown) => { if (!isConnectionClosed(e) && !isTimedOut(e)) answered(); }).finally(() => { asking = false; });
      }
      if (missingSince !== null && now - missingSince >= RENDERER.engine.silentMs && useEngine.getState().down !== 'silent') { droppedAt = now; useEngine.setState({ down: 'silent' }); }
    };
    tick();
    const timer = setInterval(tick, RENDERER.engine.tickMs);
    return () => { alive = false; clearInterval(timer); if (useEngine.getState().down === 'silent') { droppedAt = Date.now(); useEngine.setState({ down: null }); } };
  }, [connection, ping]);
  useEffect(() => {
    if (closed) useEngine.setState({ down: 'closed' });
    else if (useEngine.getState().down === 'closed') useEngine.setState({ down: null });
  }, [closed]);
}
