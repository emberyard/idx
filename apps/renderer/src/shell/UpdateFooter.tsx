import { describeUpdate, footerShows } from './updateText';
import { useUpdateStatus } from './UpdatePill';
import { UpdateControls } from './UpdateControls';
import { UpdateHeadlines } from './UpdateHeadlines';

/**
 * ticket 226: the update state in the sidebar footer, above Settings. Quiet states (idle, checking, up to date, a skipped
 * update) show nothing here: they live in Settings ▸ About and the app menu, so the footer never nags. It shows a
 * download in progress (with percent), a ready update (Restart / Release notes / Skip this version) and a failed download (Retry, quiet: error colour is for real errors). A failed update CHECK is not shown here (ticket 395): it is a quiet note in Settings ▸ About while main retries in the background.
 */
export function UpdateFooter() {
  const status = useUpdateStatus();
  if (!footerShows(status)) return null;
  const { text } = describeUpdate(status);
  const percent = status.state === 'downloading' ? status.percent : undefined;
  return (
    <section aria-label="Update" data-testid="update-footer" role="status"
      className="mx-2 mb-1 flex flex-col gap-1.5 rounded-md border border-sidebar-border px-2.5 py-2 text-xs">
      <p className="text-sidebar-foreground">{text}</p>
      <UpdateHeadlines status={status} />
      {percent === undefined || !Number.isFinite(percent) ? null : (
        <div role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, percent))} className="h-1 overflow-hidden rounded-full bg-sidebar-border">
          <div className="h-full bg-sidebar-foreground/60" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
        </div>
      )}
      <UpdateControls status={status} />
    </section>
  );
}
