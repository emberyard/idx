import { createContext, useContext, type ReactNode } from 'react';

/**
 * ticket 1266: rows of the earlier part of a chat that went on in another agent (that agent's own chat, drawn above the hand-over line).
 * They read exactly as they did, but their actions (edit, rewind, retry, fork) belong to the earlier chat, so they are left out here.
 */
export const EarlierRowsContext = createContext(false);
export function NotInEarlier({ children }: { children: ReactNode }) {
  return useContext(EarlierRowsContext) ? null : <>{children}</>;
}
