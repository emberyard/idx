import { type DependencyList, useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../lib/useAsync';

/**
 * ticket 1602: a query that never blanks its page. The last answer stays while the next one loads (`updating`), and a failed refresh keeps it too
 * (`failed`, with Retry). `data` is null only until the very first answer. A different `key` (a new range or a new breakdown) starts a fresh
 * answer but keeps showing the last figures until it lands.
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
  return { ...state, retry };
}
