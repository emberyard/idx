import { BackgroundList } from '../chat/BackgroundCalm';
import { BackgroundWork } from '../chat/BackgroundWork';
import type { NoteItem } from '../chat/backgroundCount';

/** IDX-1552: the thread's one line and the Details list, rendered together as the window does (tests read rows from the list, counts from the line). */
export function BackgroundBoth({ sessionId = 's1', notes }: { sessionId?: string; notes?: readonly NoteItem[] }) {
  return <div data-testid="bgboth"><BackgroundWork sessionId={sessionId} {...(notes ? { notes } : {})} /><BackgroundList sessionId={sessionId} /></div>;
}
