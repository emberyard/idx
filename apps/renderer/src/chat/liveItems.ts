import { createContext } from 'react';
import type { TimelineItem } from './timeline';

/**
 * ticket 689: the chat's timeline as the transcript built it, for rows that describe the live turn (a queued message says which running step
 * it waits for). One build per transcript, shared; a row never builds its own.
 */
export const LiveItemsContext = createContext<readonly TimelineItem[]>([]);
