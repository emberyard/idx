import { describeUpdate } from './updateText';
import { cn } from '../lib/cn';
import { useUpdateStatus } from './UpdatePill';
import { UpdateControls } from './UpdateControls';
import { UpdateHeadlines } from './UpdateHeadlines';

/**
 * ticket 226: the update state in the sidebar footer, above Settings. Quiet states (idle, checking, up to date, a skipped
 * update) show nothing here: they live in Settings ▸ About and the app menu, so the footer never nags. It shows a
 * download in progress (with percent), a ready update (Restart / Release notes / Skip this version) and a failure (Retry).
 */
export function UpdateFooter() {
  const status = useUpdateStatus();
  const shown = status.state === 'available' || status.state === 'downloading' || status.state === 'error'
    || (status.state === 'ready' && !status.skipped && !status.checking);
  if (!shown) return null;
  const { tone, text } = describeUpdate(status);
  const percent = status.state === 'downloading' ? status.percent : undefined;
  return (
    <section aria-label="Update" data-testid="update-footer" role="status"
      className="mx-2 mb-1 flex flex-col gap-1.5 rounded-md border border-sidebar-border px-2.5 py-2 text-xs">
      <p className={cn('text-sidebar-foreground', tone === 'error' && 'text-destructive')}>{text}</p>
      <UpdateHeadlines status={status} />
      {percent === undefined ? null : (
        <div role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-sidebar-border">
          <div className="h-full bg-sidebar-foreground/60" style={{ width: `${percent}%` }} />
        </div>
      )}
      <UpdateControls status={status} />
    </section>
  );
}
