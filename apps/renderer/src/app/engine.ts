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
export const useEngine = create<{ down: EngineDown; /** When the silence or the drop began, for the seconds on the line. */ since: number; /** The message boxes on screen, oldest first: the first one says the line. */ boxes: readonly string[] }>(() => ({ down: null, since: 0, boxes: [] }));

let saidAt = 0;
useEngine.subscribe((s, p) => { if (p.down !== null && s.down !== p.down) saidAt = Date.now(); });
/** Was the line on screen at `at` or just before? Then it has said what a failure notice would. A drop too short for a line has not. */
export const lineSaidSince = (at: number): boolean => useEngine.getState().down !== null || saidAt >= at - RENDERER.engine.saidWithinMs;

/** ticket 2023: resolves when the service can be talked to (at once when it can). */
export const engineBack = (): Promise<void> => useEngine.getState().down === null ? Promise.resolve() : new Promise((done) => {
  const off = useEngine.subscribe((s) => { if (s.down === null) { off(); done(); } });
});

/** One per window: pings while connected and keeps `useEngine` true to it. */
export function useEngineWatch(connection: ConnectionStatus, ping: () => Promise<unknown>): void {
  const closed = useReconnectNotice(connection);
  useEffect(() => {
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
      if (missingSince !== null && now - missingSince >= RENDERER.engine.silentMs && useEngine.getState().down !== 'silent') useEngine.setState({ down: 'silent', since: missingSince });
    };
    tick();
    const timer = setInterval(tick, RENDERER.engine.tickMs);
    // ticket 2023: a silent service stays silent until it answers; a socket that drops meanwhile (a restart) must not release what waits.
    return () => { alive = false; clearInterval(timer); };
  }, [connection, ping]);
  useEffect(() => {
    if (closed) useEngine.setState({ down: 'closed', since: Date.now() - RENDERER.reconnect.quietMs });
    else if (useEngine.getState().down === 'closed') useEngine.setState({ down: null });
  }, [closed]);
}
