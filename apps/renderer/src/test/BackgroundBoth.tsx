import { BackgroundWork } from '../chat/BackgroundWork';
import type { NoteItem } from '../chat/backgroundCount';
import { WorkTab } from '../info/WorkTab';

/** IDX-1552: the thread's one line and Details ▸ Work, rendered together as the window does (tests read rows from the list, counts from the line). */
export function BackgroundBoth({ sessionId = 's1', notes }: { sessionId?: string; notes?: readonly NoteItem[] }) {
  return <div data-testid="bgboth"><BackgroundWork sessionId={sessionId} {...(notes ? { notes } : {})} /><WorkTab sessionId={sessionId} projectId="p1" /></div>;
}
