import { RENDERER } from '#config';
import { useEffect, useRef, useState } from 'react';
import type { ConnectionStatus } from '../host/rpc';

/** One calm line: what is happening, and that the place is kept while it tries again. */
export const RECONNECT_NOTICE = 'Reconnecting to the host. Your place is kept, and it tries again on its own.';

/**
 * Whether to show the reconnect notice. A socket that drops (the Mac woke, the host restarted) and comes
 * back within `quietMs` reconnects silently; only an outage that lasts shows the notice. Down = from the first
 * 'closed' until the next 'open' ('connecting' retries in between still count as down).
 */
export function useReconnectNotice(connection: ConnectionStatus, quietMs: number = RENDERER.reconnect.quietMs): boolean {
  const [show, setShow] = useState(false);
  const down = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (connection === 'open') {
      down.current = false;
      clearTimeout(timer.current);
      timer.current = undefined;
      setShow(false);
    } else if (connection === 'closed' && !down.current) {
      down.current = true;
      timer.current = setTimeout(() => { setShow(true); }, quietMs);
    }
  }, [connection, quietMs]);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  return show;
}
