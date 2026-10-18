import { WHATS_NEW } from '#config';
import type { UpdateStatus } from '../host/preload';

/** IDX-331: the one or two headline changes of an update that is coming, shown before restarting (nothing when its notes did not arrive). */
export function UpdateHeadlines({ status }: { status: UpdateStatus }) {
  const notes = status.state === 'available' || status.state === 'downloading' || status.state === 'ready' ? status.notes : undefined;
  if (!notes || notes.length === 0 || (status.state === 'ready' && status.skipped)) return null;
  return (
    <div data-testid="update-headlines" className="flex flex-col gap-0.5 text-sidebar-muted-foreground">
      <p className="font-medium">{WHATS_NEW.updateLead}</p>
      <ul className="list-disc pl-4">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}
