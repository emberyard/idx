import { AGENT_UPDATES, PRODUCT_NAME, UPDATE_CENTRE } from '#config';
import { BRAND_ICON_IDS, type BrandIconId } from '@idx/protocol/brand-icons';
import { Check as Tick, Download, X } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { preload } from '../host/preload';
import { useClient } from '../store/context';
import { BrandIcon } from '../ui/BrandIcon';
import { Button, Check, Dialog, DialogFooter, Fold, IconButton, Loader, Popover, TextLink, Tooltip } from '../ui';
import { startUpdate } from './UpdateCentre';
import { requestRestart } from './restartSheetState';
import { showCard, useReadyCard } from './readyCardState';
import { useUpdateStatus } from './UpdatePill';
import { APP_ROW_ID, centreView, highlightsOf, itemsOf, pickedOf, setCentre, toggleTick, updateLabel, useCentre, type CentreView, type UpdateItem } from './updateCentreState';

const C = UPDATE_CENTRE;
const P = C.popover;

/**
 * The round update button with its "Updates" popover (one row per thing that has an update) and the one dialog that exists only when
 * the app itself restarts. Self-contained and with no layout of its own: the place that mounts it (the sidebar's icon row) decides where it sits.
 * It renders nothing while nothing is ready. Needs `UpdateCentreEngine` mounted once.
 */
export function UpdateButton() {
  const app = useUpdateStatus();
  const s = useCentre();
  const view = centreView(app, s.agents);
  const anchor = useRef<HTMLSpanElement>(null);
  const idle = s.phase === 'idle';
  const show = (view.ready && idle) || s.popover;
  // Ticket 1735: with the app's card folded away (or not opened because chats are running) the icon carries a calm dot, and a click shows the card.
  const card = useReadyCard();
  const armed = app.state === 'ready' && app.waiting === true;
  const version = view.app?.version;
  const cardHidden = version !== undefined && !armed && card.openFor !== version;
  // The popover never shows an empty list: when the last thing is done, it closes.
  useEffect(() => { if (s.popover && idle && !view.ready) setCentre({ popover: false }); }, [s.popover, idle, view.ready]);
  return (
    <>
      {show ? (
        <span ref={anchor} className="inline-flex" data-testid="update-centre-button">
          <Tooltip label={C.button}>
            <IconButton label={C.button} size="sm" variant="quiet" shape="round" aria-expanded={s.popover} aria-haspopup="dialog" onClick={() => (cardHidden && version !== undefined ? showCard(version) : setCentre({ popover: !s.popover }))}
              className="relative border border-border">
              <Download />
              {cardHidden ? <span aria-hidden data-testid="update-ready-dot" className="absolute right-0 top-0 size-1.5 rounded-full bg-muted-foreground" /> : null}
            </IconButton>
          </Tooltip>
        </span>
      ) : null}
      <UpdatePopover view={view} anchor={anchor} open={show && s.popover} />
      <UpdateDialog view={view} open={s.dialog} />
    </>
  );
}

/** The agent's own mark; the app has a tile with its initial. */
function Mark({ item }: { item: UpdateItem }) {
  if (item.kind === 'agent' && (BRAND_ICON_IDS as readonly string[]).includes(item.id)) return <BrandIcon id={item.id as BrandIconId} size="icon" />;
  return <span aria-hidden className="grid size-icon place-items-center rounded-sm bg-overlay-selected type-caption text-foreground">{PRODUCT_NAME.slice(0, 1)}</span>;
}

/** Long versions are cut in the middle ("2026.10.2…ab12c"), never at the end. */
const cut = (v: string, max = 12): string => (v.length <= max ? v : `${v.slice(0, Math.ceil((max - 1) / 2))}…${v.slice(-Math.floor((max - 1) / 2))}`);

/** "installed → available" in the mono tabular figure style; "newer version" when either one is not known. */
function Versions({ item }: { item: UpdateItem }) {
  if (!item.installed || !item.available) return <span className="type-meta text-muted-foreground">{P.newerVersion}</span>;
  return <Tooltip bare label={`${item.installed} → ${item.available}`}><span aria-description={`${item.installed} → ${item.available}`} className="type-code whitespace-nowrap tabular-nums text-muted-foreground">{cut(item.installed)} → {cut(item.available)}</span></Tooltip>;
}

function Lead({ item, ticked, onTick, running }: { item: UpdateItem; ticked: boolean; onTick: () => void; running: boolean }) {
  if (item.state === 'updating' || item.state === 'queued') return <Loader still={item.state === 'queued'} />;
  if (item.state === 'waiting' && running) return <Loader still />;
  if (item.state === 'updated') return <Tick aria-label={P.updated} className="size-icon text-ok-text" />;
  if (item.state === 'failed') return <X aria-label={P.failed} className="size-icon text-danger-text" />;
  if (item.manual) return null;
  return <Check checked={ticked} onChange={onTick} aria-label={P.pick(item.name)} data-update-focus="" />;
}

function Right({ item, onRetry, onUndo }: { item: UpdateItem; onRetry: () => void; onUndo: () => void }) {
  if (item.state === 'updated' && item.undoable) return <Button size="sm" variant="quiet" onClick={onUndo} data-update-focus="" data-testid="update-centre-undo">{AGENT_UPDATES.major.undo}</Button>;
  if (item.state === 'failed') {
    return (
      <Tooltip bare label={item.error ?? ''}>
      <span className="flex items-center gap-1">
        <span className="type-meta text-danger-text" aria-description={item.error}>{P.failed}</span>
        <Button size="sm" variant="quiet" onClick={onRetry} data-update-focus="">{item.kind === 'app' ? P.tryAgain : P.retry}</Button>
      </span>
      </Tooltip>
    );
  }
  if (item.state === 'waiting') return <span className="type-meta text-muted-foreground">{P.waiting}</span>;
  if (item.manual && item.command) {
    const command = item.command;
    return (
      <Tooltip label={command}>
        <TextLink className="type-meta" data-update-focus="" onClick={() => void copyText(command, P.copyWhat)}>{P.runYourself}</TextLink>
      </Tooltip>
    );
  }
  return <Versions item={item} />;
}

export function UpdatePopover({ view, anchor, open }: { view: CentreView; anchor: React.RefObject<HTMLElement | null>; open: boolean }) {
  const client = useClient();
  const s = useCentre();
  const primary = useRef<HTMLButtonElement>(null);
  const items = itemsOf(view, s, preload().appVersion);
  const picked = pickedOf(items, s.unticked);
  const running = s.phase === 'agents' || s.phase === 'app-wait' || s.phase === 'restarting';
  const done = s.phase === 'done';
  const hasApp = items.some((i) => i.kind === 'app');
  const notes = highlightsOf(view.app?.notes).shown;
  const label = running ? P.updating : done ? P.done : updateLabel(picked.count, picked.total);
  // ticket 1363: the app's Restart did not install; Try again asks main again (it asks first when chats are running).
  const retryApp = () => {
    setCentre({ popover: false });
    requestRestart(anchor.current);
  };
  const start = () => {
    if (done) { setCentre({ popover: false }); return; }
    if (picked.withApp) setCentre({ popover: false, dialog: true });
    else void startUpdate(client, picked.ids, false);
  };
  // Up and Down move between the rows; the footer's button is where focus starts, so Enter updates at once.
  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-update-focus]:not(:disabled)')];
    if (all.length === 0) return;
    e.preventDefault();
    const at = all.findIndex((el) => el === document.activeElement || el.contains(document.activeElement));
    const next = e.key === 'ArrowDown' ? (at < 0 ? 0 : Math.min(all.length - 1, at + 1)) : (at < 0 ? all.length - 1 : Math.max(0, at - 1));
    all[next]?.focus();
  };
  return (
    <Popover open={open} onOpenChange={(o) => setCentre({ popover: o })} anchorRef={anchor} label={P.title} side="top" align="end" initialFocusRef={primary} className="w-80 max-w-[calc(100vw-1rem)]">
      <div className="flex flex-col p-3" data-testid="update-centre-popover" onKeyDown={arrows}>
        <div className="flex h-control items-center justify-between gap-2">
          <h2 className="header-title">{P.title}</h2>
          <span className="type-ui tabular-nums text-muted-foreground" aria-label={`${items.length}`}>{items.length}</span>
        </div>
        <ul className="flex flex-col" data-testid="update-centre-rows">
          {items.map((item) => (
            <li key={item.id} data-update-row={item.id} className="flex flex-col">
              <div className={cn('flex h-control items-center gap-2', item.manual && 'text-foreground')}>
                <span className="grid size-control-xs shrink-0 place-items-center"><Lead item={item} ticked={!s.unticked.includes(item.id)} onTick={() => toggleTick(item.id)} running={running} /></span>
                <span className="grid size-icon shrink-0 place-items-center"><Mark item={item} /></span>
                <Tooltip bare label={item.name}><span className="min-w-0 flex-1 truncate type-ui text-foreground">{item.name}</span></Tooltip>
                <span className="shrink-0"><Right item={item} onRetry={() => (item.kind === 'app' ? retryApp() : void startUpdate(client, [item.id], false))} onUndo={() => void client.call('agentUpdates.undo', { id: item.id }).then((agents) => setCentre({ agents, agentsLoaded: true })).catch(() => undefined)} /></span>
              </div>
              {item.major && item.state !== 'updated' ? (
                <p className="pb-1 pl-14 type-meta text-muted-foreground" data-testid="update-centre-major"><span className="text-foreground">{AGENT_UPDATES.major.badge}</span>. {AGENT_UPDATES.major.hint}</p>
              ) : null}
              {item.kind === 'app' && item.state === 'failed' && item.error ? (
                <p className="pb-1 pl-14 type-meta text-foreground" data-testid="update-centre-app-reason">{item.error}</p>
              ) : null}
              {item.id === APP_ROW_ID && notes.length > 0 ? (
                <Fold label={P.whatsNew} className="pl-14" headerClassName="type-meta">
                  <ul className="flex flex-col gap-1 pb-1 pl-5 type-meta text-muted-foreground" data-testid="update-centre-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
                </Fold>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center gap-2">
          <p className="min-w-0 flex-1 type-meta text-muted-foreground">{hasApp ? `${P.chatsKeepWorking} ${P.appRestartsLast}` : P.chatsKeepWorking}</p>
          <Button size="sm" variant="quiet" onClick={() => setCentre({ popover: false })}>{P.later}</Button>
          <Button variant="primary" ref={primary} size="sm" disabled={running || (!done && picked.count === 0)} onClick={start}>{label}</Button>
        </div>
      </div>
    </Popover>
  );
}

/** Only when the app itself will restart: says why there is a second step and lists what is ticked. */
export function UpdateDialog({ view, open }: { view: CentreView; open: boolean }) {
  const client = useClient();
  const s = useCentre();
  const D = C.dialog;
  const cancel = useRef<HTMLButtonElement>(null);
  const items = itemsOf(view, s, preload().appVersion).filter((i) => !i.manual && !s.unticked.includes(i.id));
  const picked = pickedOf(items, []);
  return (
    <Dialog open={open} onOpenChange={(o) => setCentre({ dialog: o })} title={D.title} description={D.lead} initialFocusRef={cancel}>
      <ul className="flex flex-col px-4 pb-3 pt-2" data-testid="update-centre-dialog">
        {items.map((item) => (
          <li key={item.id} data-row={item.id} className="flex h-control items-center gap-2">
            <span className="grid size-icon shrink-0 place-items-center"><Mark item={item} /></span>
            <span className="min-w-0 flex-1 truncate type-ui text-foreground">{item.name}</span>
            <Versions item={item} />
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button ref={cancel} variant="secondary" onClick={() => setCentre({ dialog: false })}>{D.cancel}</Button>
        <Button variant="primary" disabled={items.length === 0} onClick={() => { setCentre({ popover: true }); void startUpdate(client, picked.ids, picked.withApp); }}>{D.update}</Button>
      </DialogFooter>
    </Dialog>
  );
}
