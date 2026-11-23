import { RESTART_RESUME } from '#config';
import { toast } from '../ui/Toast';

/** Launches already announced in this window (the broadcast and the pull after load can both bring the same one). */
const shown = new Set<number>();

/**
 * Ticket 1382: one calm notice after a launch that carried chats on by themselves ("Carried on 3 chats after the restart"), with a link
 * to the list of active chats. Each chat also shows "Continued after restart" where it carried on.
 */
export function showCarriedOn(c: { sessionIds: readonly string[]; at: number } | null | undefined, open: () => void): void {
  if (!c || c.sessionIds.length === 0 || shown.has(c.at)) return;
  shown.add(c.at);
  toast({ title: RESTART_RESUME.copy.summary(c.sessionIds.length), tone: 'neutral', action: { label: RESTART_RESUME.copy.summaryAction, onClick: open } });
}
