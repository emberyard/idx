import { UPDATE_CENTRE } from '#config';
import { Download, RotateCw } from 'lucide-react';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Button, Loader, Meter } from '../ui';
import { ArmedRow } from './RestartSheet';
import { disarmUpdate, requestRestart, useRestartSheet } from './restartSheetState';
import { startUpdate } from './UpdateCentre';
import { useUpdateStatus } from './UpdatePill';
import { progressOf, useCentre } from './updateCentreState';

const C = UPDATE_CENTRE;

/**
 * Ticket 1113: the update progress line ("Updating OpenCode · 0 of 2 updated", "Restart when idle", a failure with Try again, a download). Self-contained
 * and with no layout of its own: it is meant for the window status strip. Renders nothing when nothing is going on.
 */
/** The progress line above the sidebar footer: agents updating, the app waiting for an idle moment, a failure with Try again, or a download. Nothing when nothing is going on. */
export function UpdateProgress() {
  const client = useClient();
  const app = useUpdateStatus();
  const s = useCentre();
  const armed = useRestartSheet().armed;
  const p = progressOf(s, app);
  if (armed) return <section aria-label="Update" role="status" data-testid="update-progress" className="mx-2 mb-1 flex flex-col gap-1.5 rounded-md border border-sidebar-border px-2.5 py-2 type-meta"><ArmedRow onCancel={disarmUpdate} /></section>;
  if (!p) return null;
  const G = C.progress;
  const row = (icon: React.ReactNode, text: string, action?: React.ReactNode, extra?: React.ReactNode) => (
    <section aria-label="Update" role="status" data-testid="update-progress" className="mx-2 mb-1 flex flex-col gap-1.5 rounded-md border border-sidebar-border px-2.5 py-2 type-meta">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="inline-grid size-icon shrink-0 place-items-center text-muted-foreground [&_svg]:size-icon">{icon}</span>
        <p className={cn('min-w-0 flex-1 text-sidebar-foreground', p.kind === 'failed' ? '' : 'truncate')}>{text}</p>
        {action}
      </div>
      {extra}
    </section>
  );
  switch (p.kind) {
    case 'agents': return row(<Loader className="size-icon-status" />, G.updating(p.name, p.done, p.total));
    case 'waiting': return row(<RotateCw />, G.waitingIdle, <Button size="sm" variant="secondary" onClick={(e) => requestRestart(e.currentTarget)}>{G.restartNow}</Button>);
    case 'restarting': return row(<Loader className="size-icon-status" />, G.restarting);
    case 'done': return row(<Download />, G.updated(p.count));
    case 'failed': return row(<RotateCw />, p.row.status === 'blocked' ? G.blocked(p.row.name, p.row.error ?? '') : G.failed(p.row.name, p.row.error ?? ''),
      <Button size="sm" variant="secondary" onClick={() => void startUpdate(client, [p.row.id], false)}>{G.retry}</Button>);
    case 'downloading': return row(<Download />, G.downloading(p.version, p.percent), undefined,
      p.percent === undefined || !Number.isFinite(p.percent) ? null : <Meter label="Update download" value={Math.min(100, Math.max(0, p.percent))} valueText={`${Math.round(Math.min(100, Math.max(0, p.percent)))}% downloaded`} />);
  }
}
