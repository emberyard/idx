import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/useAsync';
import { useIdxOr } from '../store/context';

/**
 * ticket 1602: a query that never blanks its page. The last answer stays while the next one loads (`updating`), and a failed refresh keeps it too
 * (`failed`, with Retry). `data` is null only until the very first answer. A different `key` (a new range or a new breakdown) starts a fresh
 * answer but keeps showing the last figures until it lands.
 * ticket 1575: a call that failed because the connection to the host closed (the host restarted, or the socket dropped) asks again by itself, once, when the
 * connection is back, so the page never waits for a click it should not need. Any other failure stays until the person asks again.
 */
export interface LiveState<T> { data: T | null; updating: boolean; failed: string | null; retry(): void }

export function useLive<T>(fn: () => Promise<T>, deps: DependencyList): LiveState<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ data: T | null; updating: boolean; failed: string | null }>({ data: null, updating: true, failed: null });
  useEffect(() => {
    let live = true;
    setState((s) => ({ data: s.data, updating: true, failed: null }));
    fn().then(
      (data) => { if (live) setState({ data, updating: false, failed: null }); },
      (e: unknown) => { if (live) setState((s) => ({ data: s.data, updating: false, failed: errorMessage(e) })); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const connection = useIdxOr((st) => st.connection, 'open');
  const lost = useRef(false);
  const asked = useRef(false);
  useEffect(() => {
    if (connection !== 'open') { lost.current = true; return; }
    if (state.failed !== null) {
      // Back (or never gone): a failure that came while the connection was lost is asked again once.
      if (lost.current && !asked.current) { asked.current = true; lost.current = false; setNonce((n) => n + 1); }
    } else { asked.current = false; if (!state.updating) lost.current = false; }
  }, [connection, state.failed, state.updating]);
  return { ...state, retry };
}
