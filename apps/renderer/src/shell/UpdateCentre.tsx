import { AGENT_UPDATES, UPDATE_CENTRE, UPDATE_NOTES_URL, UPDATE_UI } from '#config';
import { Copy, Download, RotateCw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { preload } from '../host/preload';
import type { AgentUpdateRow } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { Button, Dialog, DialogFooter, IconButton, Loader, Meter, Popover, Table, Td, Th, toast, Tooltip, Tr } from '../ui';
import { useUpdateStatus } from './UpdatePill';
import { ageText, appReady, centreState, centreView, highlightsOf, progressOf, setCentre, useCentre, type CentreView } from './updateCentreState';

const C = UPDATE_CENTRE;

/** Start the update: the agents first (their own commands, in the host), then the app, which restarts last and only when no chat is working. */
export async function startUpdate(client: { call: (m: 'agentUpdates.run', p: { ids?: string[] }) => Promise<import('../host/rpc').AgentUpdatesState> }, ids: string[], withApp: boolean): Promise<void> {
  setCentre({ dialog: false, popover: false });
  if (ids.length === 0) { setCentre({ phase: 'app-wait', ids: [], withApp }); return; }
  try {
    const agents = await client.call('agentUpdates.run', { ids });
    setCentre({ agents, agentsLoaded: true, ids, withApp, phase: 'agents', updatedCount: 0 });
  } catch {
    toast({ title: C.progress.startFailed, tone: 'error' });
  }
}

/**
 * The one place that moves the update along. Rendered once (in the sidebar). It loads the agent rows and follows the host's changes, then:
 * when the agents are done it goes on to the app; the app restarts only when no chat is working (otherwise it waits and says so).
 */
export function UpdateCentreEngine() {
  const client = useClient();
  const app = useUpdateStatus();
  const s = useCentre();
  const working = useIdx((st) => Object.values(st.sessions).some((x) => x.status === 'working' && !x.archived));

  useEffect(() => {
    let on = true;
    void client.call('agentUpdates.get', {}).then((agents) => { if (on) setCentre({ agents, agentsLoaded: true }); }).catch(() => undefined);
    const off = client.on('agentUpdates.changed', ({ state }) => setCentre({ agents: state, agentsLoaded: true }));
    return () => { on = false; off(); };
  }, [client]);

  // Opening the popover or the dialog looks again, so the list is current.
  useEffect(() => {
    if (s.popover || s.dialog) void client.call('agentUpdates.get', { fresh: true }).then((agents) => setCentre({ agents, agentsLoaded: true })).catch(() => undefined);
  }, [s.popover, s.dialog, client]);

  // The agents finished: on to the app, or finish.
  useEffect(() => {
    if (s.phase !== 'agents' || s.agents.running) return;
    const started = s.agents.rows.filter((r) => s.ids.includes(r.id));
    const updatedCount = started.filter((r) => r.status === 'updated').length;
    if (s.withApp && appReady(app)) setCentre({ phase: 'app-wait', updatedCount });
    else if (started.some((r) => r.status === 'failed' || r.status === 'blocked') || updatedCount === 0) setCentre({ phase: 'idle', updatedCount });
    else setCentre({ phase: 'done', updatedCount });
  }, [s.phase, s.agents, s.ids, s.withApp, app]);

  // The app restarts last, and only when no chat is working.
  useEffect(() => {
    if (s.phase !== 'app-wait') return;
    if (!appReady(app)) { setCentre({ phase: 'idle' }); return; }
    if (working) return;
    setCentre({ phase: 'restarting' });
    void preload().update.install().finally(() => { if (centreState().phase === 'restarting') setCentre({ phase: 'idle' }); });
  }, [s.phase, app, working]);

  useEffect(() => {
    if (s.phase !== 'done') return;
    const t = setTimeout(() => setCentre({ phase: 'idle' }), AGENT_UPDATES.doneShownMs);
    return () => clearTimeout(t);
  }, [s.phase]);
  return null;
}

const versions = (r: AgentUpdateRow): string => `${r.installed} → ${r.available}`;

/** The sidebar footer's update button (round, quiet, only when something is ready) with its popover and dialog. */
export function UpdateCentreButton() {
  const app = useUpdateStatus();
  const s = useCentre();
  const view = centreView(app, s.agents);
  const anchor = useRef<HTMLSpanElement>(null);
  const show = view.ready && s.phase === 'idle';
  return (
    <>
      {show ? (
        <span ref={anchor} className="inline-flex" data-testid="update-centre-button">
          <Tooltip label={C.button}>
            <IconButton label={C.button} size="sm" variant="quiet" shape="round" aria-expanded={s.popover} aria-haspopup="dialog" onClick={() => setCentre({ popover: !s.popover })}
              className="border border-border">
              <Download />
            </IconButton>
          </Tooltip>
        </span>
      ) : null}
      <UpdatePopover view={view} anchor={anchor} open={show && s.popover} />
      <UpdateDialog view={view} open={s.dialog} />
    </>
  );
}

export function UpdatePopover({ view, anchor, open, now = Date.now() }: { view: CentreView; anchor: React.RefObject<HTMLElement | null>; open: boolean; now?: number }) {
  const P = C.popover;
  const { shown, more } = highlightsOf(view.app?.notes);
  const age = ageText(view.app?.checkedAt, now);
  return (
    <Popover open={open} onOpenChange={(o) => setCentre({ popover: o })} anchorRef={anchor} label={P.title} side="top" align="end" className="w-88 max-w-[calc(100vw-1rem)]">
      <div className="flex flex-col gap-3 p-4" data-testid="update-centre-popover">
        <div className="flex flex-col gap-0.5">
          <h2 className="section-title">{P.title}</h2>
          {view.app ? <p className="type-meta text-muted-foreground tabular-nums">{P.versionLine(view.app.version, age)}</p> : null}
        </div>
        {shown.length > 0 ? (
          <ul className="flex list-disc flex-col gap-1.5 pl-4 type-ui text-foreground">{shown.map((n) => <li key={n}>{n}</li>)}</ul>
        ) : null}
        {more > 0 ? <p className="type-ui font-medium text-foreground-strong">{P.more(more)}</p> : null}
        {view.auto.length > 0 ? <p className="type-meta text-muted-foreground">{P.agentsLead(view.auto.length)}</p> : null}
        <div className="flex items-center justify-between gap-2">
          {view.app ? <Button size="sm" variant="quiet" onClick={() => void preload().openExternal(UPDATE_NOTES_URL(view.app!.version))}>{P.notes}</Button> : <span />}
          <span className="flex items-center gap-1.5">
            {view.app ? <Button size="sm" variant="quiet" onClick={() => void preload().update.skip()}>{UPDATE_UI.skip}</Button> : null}
            <Button size="sm" onClick={() => setCentre({ popover: false, dialog: true })}>{P.update}</Button>
          </span>
        </div>
      </div>
    </Popover>
  );
}

export function UpdateDialog({ view, open }: { view: CentreView; open: boolean }) {
  const client = useClient();
  const D = C.dialog;
  const working = useIdx((st) => Object.values(st.sessions).some((x) => x.status === 'working' && !x.archived));
  const cancel = useRef<HTMLButtonElement>(null);
  const nothing = !view.app && view.auto.length === 0;
  return (
    <Dialog open={open} onOpenChange={(o) => setCentre({ dialog: o })} title={D.title} {...(nothing ? {} : { description: `${D.lead(view.app !== null, view.auto.length)}. ${D.chatsKeepWorking}` })} size="wide" initialFocusRef={cancel}>
      <div className="flex flex-col gap-3 p-4 pt-3" data-testid="update-centre-dialog">
        <Table label={D.title} size="md">
          <thead>
            <tr><Th className="w-[30%]">{D.columns.item}</Th><Th className="w-[16%]">{D.columns.now}</Th><Th>{D.columns.next}</Th></tr>
          </thead>
          <tbody>
            {view.app ? (
              <Tr data-row="app">
                <Td><span className="type-ui text-foreground-strong">{D.appName}</span><span className="block type-meta text-muted-foreground">{working ? D.appNoteBusy : D.appNote}</span></Td>
                <Td className="tabular-nums text-muted-foreground">{preload().appVersion}</Td>
                <Td className="tabular-nums">{view.app.version}</Td>
              </Tr>
            ) : null}
            {view.auto.map((r) => (
              <Tr key={r.id} data-row={r.id}>
                <Td className="text-foreground-strong">{r.name}</Td>
                <Td className="tabular-nums text-muted-foreground">{r.installed}</Td>
                <Td className="tabular-nums">{r.available}</Td>
              </Tr>
            ))}
            {view.manual.map((r) => (
              <Tr key={r.id} data-row={r.id}>
                <Td className="text-foreground-strong">{r.name}</Td>
                <Td className="tabular-nums text-muted-foreground">{r.installed}</Td>
                <Td>
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block tabular-nums">{r.available}</span>
                      <span className="block type-meta text-muted-foreground">{r.why}</span>
                      <code className="block whitespace-normal break-words type-code text-muted-foreground">{D.yourself(r.command ?? '')}</code>
                    </span>
                    {r.command ? <IconButton label={`${D.copy} (${r.name})`} size="xs" variant="quiet" onClick={() => void copyText(r.command!, D.copyWhat)}><Copy /></IconButton> : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </div>
      <DialogFooter>
        <Button ref={cancel} variant="secondary" onClick={() => setCentre({ dialog: false })}>{D.cancel}</Button>
        <Button disabled={nothing} onClick={() => void startUpdate(client, view.auto.map((r) => r.id), view.app !== null)}>{D.update}</Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The progress line above the sidebar footer: agents updating, the app waiting for an idle moment, a failure with Try again, or a download. Nothing when nothing is going on. */
export function UpdateProgress() {
  const client = useClient();
  const app = useUpdateStatus();
  const s = useCentre();
  const p = progressOf(s, app);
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
    case 'waiting': return row(<RotateCw />, G.waitingIdle, <Button size="sm" variant="secondary" onClick={() => void preload().update.install()}>{G.restartNow}</Button>);
    case 'restarting': return row(<Loader className="size-icon-status" />, G.restarting);
    case 'done': return row(<Download />, G.updated(p.count));
    case 'failed': return row(<RotateCw />, p.row.status === 'blocked' ? G.blocked(p.row.name, p.row.error ?? '') : G.failed(p.row.name, p.row.error ?? ''),
      <Button size="sm" variant="secondary" onClick={() => void startUpdate(client, [p.row.id], false)}>{G.retry}</Button>);
    case 'downloading': return row(<Download />, G.downloading(p.version, p.percent), undefined,
      p.percent === undefined || !Number.isFinite(p.percent) ? null : <Meter label="Update download" value={Math.min(100, Math.max(0, p.percent))} valueText={`${Math.round(Math.min(100, Math.max(0, p.percent)))}% downloaded`} />);
  }
}
