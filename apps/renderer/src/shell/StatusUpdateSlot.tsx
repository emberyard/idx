import { UpdateProgress } from './UpdateProgress';

/** Ticket 1113: the window status strip's slot for the update progress line (it renders nothing while nothing is going on). The strip owns the layout. */
export function StatusUpdateSlot() {
  return <UpdateProgress />;
}
