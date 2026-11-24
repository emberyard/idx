import { RENDERER } from '#config';
import { useEffect, useRef, useState } from 'react';
import type { ConnectionStatus } from '../host/rpc';

/**
 * Whether to show "Reconnecting to the host…". A socket that drops (the Mac woke, the host restarted) and comes
 * back within `quietMs` reconnects silently; only an outage that lasts shows the notice. Down = from the first
 * 'closed' until the next 'open' ('connecting' retries in between still count as down).
 */
export function useReconnectNotice(connection: ConnectionStatus, quietMs: number = RENDERER.reconnect.quietMs): boolean {
  const [show, setShow] = useState(false);
  // The moment the notice is due. Kept across a retry (`connecting` still counts as down) and across a development
  // double-mount, which clears the timer and would otherwise leave the flag set with nothing armed.
  const until = useRef<number | null>(null);
  useEffect(() => {
    if (connection === 'open') {
      until.current = null;
      setShow(false);
      return;
    }
    if (connection === 'closed' && until.current === null) until.current = Date.now() + quietMs;
    if (until.current === null) return;
    const wait = until.current - Date.now();
    if (wait <= 0) { setShow(true); return; }
    const timer = setTimeout(() => { setShow(true); }, wait);
    return () => clearTimeout(timer);
  }, [connection, quietMs]);
  return show;
}
