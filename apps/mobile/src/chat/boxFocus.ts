import { useCallback, useEffect, useRef } from 'react';
import { APPROVALS } from '@idx/protocol/config';
import { create } from 'zustand';

/** ticket 1904: a tap elsewhere (Reply in the verdict card, "Ask about this line" in Changes) asks for the message box of a chat with the keyboard up. The box clears it. */
export const useBoxFocus = create<{ id: string | null; /** The chat whose message box has the keyboard: its request card is the smaller one. */ typing: string | null; /** The chat whose message box holds words that answer what waits: its Send is the one button that sends the answer. */ answers: string | null }>(() => ({ id: null, typing: null, answers: null }));
export const focusBox = (id: string): void => useBoxFocus.setState({ id });

/**
 * What a button does can change under a finger: a request arrives, or is answered on the Mac. For a moment after such a change a press on it does
 * nothing, so nobody refuses or allows a request with a tap meant for something else. `fresh`: its first moment on the screen is such a change too.
 */
export function useSteady(what: string, fresh = false): () => boolean {
  const seen = useRef<{ what: string; at: number } | null>(null);
  seen.current ??= { what, at: fresh ? Date.now() : 0 };
  useEffect(() => { if (seen.current?.what !== what) seen.current = { what, at: Date.now() }; }, [what]);
  return useCallback(() => Date.now() - (seen.current?.at ?? 0) >= APPROVALS.armMs, []);
}
