import { UPDATE_CENTRE, UPDATE_NOTES_URL, UPDATE_UI } from '#config';
import { Copy, Download } from 'lucide-react';
import { useRef } from 'react';
import { copyText } from '../lib/clipboard';
import { preload } from '../host/preload';
import type { AgentUpdateRow } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { Button, Dialog, DialogFooter, IconButton, Popover, Table, Td, Th, Tooltip, Tr } from '../ui';
import { startUpdate } from './UpdateCentre';
import { useUpdateStatus } from './UpdatePill';
import { ageText, centreView, highlightsOf, setCentre, useCentre, type CentreView } from './updateCentreState';

const C = UPDATE_CENTRE;

/**
 * Ticket 1113: the round update button, with its "Update ready" popover and the update dialog. Self-contained and with no layout of its own: the
 * place that mounts it (the sidebar's icon row) decides where it sits. It renders nothing while nothing is ready. Needs `UpdateCentreEngine` mounted once.
 */
const versions = (r: AgentUpdateRow): string => `${r.installed} → ${r.available}`;

/** The sidebar footer's update button (round, quiet, only when something is ready) with its popover and dialog. */
export function UpdateButton() {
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

