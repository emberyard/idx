import { BackgroundWork } from '../chat/BackgroundWork';
import type { NoteItem } from '../chat/backgroundCount';
import { OverviewTab } from '../info/OverviewTab';
import { WorkTab } from '../info/WorkTab';

/** IDX-1552: the thread's one line and Details ▸ Work, rendered together as the window does (tests read rows from the list, counts from the line). */
export function BackgroundBoth({ sessionId = 's1', notes, overview = false }: { sessionId?: string; notes?: readonly NoteItem[]; /** ticket 2034: background tasks of no helper are Overview's. */ overview?: boolean }) {
  return <div data-testid="bgboth"><BackgroundWork sessionId={sessionId} {...(notes ? { notes } : {})} />{overview ? <OverviewTab sessionId={sessionId} projectId="p1" goTo={() => {}} /> : null}<WorkTab sessionId={sessionId} projectId="p1" /></div>;
}
