import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { useCatchUp } from '../store/resync';
import { plainError } from './plainError';

/**
 * A user-facing message. ticket 58: Electron prefixes every failed IPC call with "Error invoking remote method
 * 'idx:…': Error: " — a dev-looking string that must never reach the UI; only the cause is shown.
 * ticket 1350: and only when the cause is a plain sentence. A stack, an error code, JSON or a path inside the app gives the plain next step instead.
 */
export const errorMessage = (e: unknown): string => plainError(e);
export interface AsyncState<T> {
  status: 'loading' | 'ready' | 'error';
  data: T | null;
  error: string | null;
  retry: () => void;
}

export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList): AsyncState<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<Omit<AsyncState<T>, 'retry'>>({ status: 'loading', data: null, error: null });
  const latest = useRef(fn);
  latest.current = fn;
  const turn = useRef(0);
  useEffect(() => {
    const mine = ++turn.current;
    setState((s) => ({ status: 'loading', data: s.data, error: null }));
    fn().then(
      (data) => mine === turn.current && setState({ status: 'ready', data, error: null }),
      (e: unknown) => mine === turn.current && setState({ status: 'error', data: null, error: errorMessage(e) }),
    );
    return () => {
      turn.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  // ticket 1876: after a reconnect the same question is asked again, quietly: no loading state, and a failure keeps what is shown.
  useCatchUp('async-read', async () => {
    const mine = ++turn.current;
    const data = await latest.current();
    if (mine === turn.current) setState({ status: 'ready', data, error: null });
  });
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
