import { type DependencyList, useCallback, useEffect, useState } from 'react';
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
  useEffect(() => {
    let live = true;
    setState((s) => ({ status: 'loading', data: s.data, error: null }));
    fn().then(
      (data) => live && setState({ status: 'ready', data, error: null }),
      (e: unknown) => live && setState({ status: 'error', data: null, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
