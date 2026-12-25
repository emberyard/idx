import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { AWAY_ANSWER } from '@idx/protocol/config-away';

/**
 * While a question is on the screen and the app is in front, the person is reading or typing on it. The Mac counts the phone's last call on
 * a chat before "answer for me" answers, so the chat is read again now and then. A locked or put-away phone says nothing.
 */
export function useStillReading(conn: Connection | undefined, sessionId: string, on: boolean): void {
  useEffect(() => {
    if (!on || !conn) return undefined;
    const t = setInterval(() => {
      if (AppState.currentState === 'active') void conn.call('session.messages', { id: sessionId, limit: 1 }).catch(() => undefined);
    }, AWAY_ANSWER.phoneLookMs);
    return () => clearInterval(t);
  }, [conn, sessionId, on]);
}
