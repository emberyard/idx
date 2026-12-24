import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { oldPreviews, runningOnMac, type RunItem, type RunResource, type RunResources } from '@idx/protocol/run-watch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatAge, formatBytes } from '../lib/format';
import { openLink } from '../links/openLink';
import { useActions, useClient } from '../store/context';
import { Activity } from 'lucide-react';
import { usePageColumn } from '../shell/pageFrame';
import { Button, Check, Dialog, DialogFooter, EmptyState, PageHeader, Tooltip, toast, Truncate } from '../ui';
import { useRunList } from './useRunList';

const V = RUN_WATCH.view;
const C = V.copy;

/** What is worth a word on a row beside its address: how long, and processor or memory only when they are not next to nothing. Pure. */
export function rowFacts(i: RunItem, res: RunResource | undefined, now: number): string[] {
  return [
    ...(res && res.cpuPct !== null && res.cpuPct >= V.cpuShownFrom ? [C.cpu(res.cpuPct)] : []),
    ...(res && res.rssBytes !== null && res.rssBytes >= V.rssShownFrom ? [formatBytes(res.rssBytes)] : []),
    ...(i.startedAt !== null ? [formatAge(Math.max(0, now - i.startedAt))] : []),
  ];
}

/** Everything behind the name, for the hover text. */
const hoverOf = (i: RunItem): string => [i.command && i.command !== i.name ? i.command : '', i.folder ?? ''].filter(Boolean).join('\n');

/** The host's resources for the listed programs, read with the list and again when the list changes. Empty until it answers; a failed look just leaves the figures out. */
function useResources(version: number): RunResources | null {
  const client = useClient();
  const [res, setRes] = useState<RunResources | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => client.call('running.resources', {})).then((r) => { if (live && r && Array.isArray(r.rows)) setRes(r); }, () => undefined);
    return () => { live = false; };
  }, [client, version]);
  return res;
}

/**
 * ticket 1792, 1912: "Running on this Mac". The programs chats left running, under the chat that started them: what each one is in words, its
 * address (a click opens it), how long, and a plain word when other devices on the network can reach it. The command is the hover text.
 * Stop asks once; "Stop old previews" lists the small preview servers older than a day, each with a tick. Nothing is stopped by itself.
 */
export function RunningOnMac() {
  const { ref: columnRef, max } = usePageColumn<HTMLDivElement>();
  const client = useClient();
  const actions = useActions();
  const { list, reload } = useRunList();
  const [version, setVersion] = useState(0);
  const res = useResources(version);
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState<RunItem | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const busy = useRef(new Set<string>());
  useEffect(() => {
    const t = window.setInterval(() => { setNow(Date.now()); setVersion((n) => n + 1); }, V.refreshMs);
    return () => window.clearInterval(t);
  }, []);
  const again = useCallback(() => { reload(); setVersion((n) => n + 1); }, [reload]);
  const stop = useCallback(async (i: RunItem) => {
    if (busy.current.has(i.id)) return;
    busy.current.add(i.id);
    try {
      const r = await client.call('running.stop', { id: i.id });
      toast({ title: r.stopped ? C.stopped : C.notRunning, tone: 'neutral' });
    } catch (e) {
      toast({ title: C.stopFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally { busy.current.delete(i.id); setAsking(null); again(); }
  }, [client, again]);

  /** This page has no Browser panel beside it: the address opens beside the chat that started the program, or in the person's browser when that chat is put away or gone. */
  const open = (i: RunItem, url: string): void => {
    const pid = i.projectId; const sid = i.sessionId;
    if (!pid || !sid || i.parent === 'archived' || i.parent === 'gone') { openLink(url, { how: 'browser' }); return; }
    openLink(url, { openInPanel: (u) => { void Promise.resolve(actions.openChat(pid, sid)).then(() => actions.openUrlInPanel(pid, u)); } });
  };

  const items = list && list.enabled ? runningOnMac(list.items) : [];
  const old = list && list.enabled ? oldPreviews(list.items, now) : [];
  // One group per chat, the chat with the newest program first; inside it newest first.
  const groups = new Map<string, { chat: RunItem; rows: RunItem[] }>();
  for (const i of [...items].reverse()) {
    const k = i.sessionId ?? '';
    const g = groups.get(k);
    if (g) g.rows.push(i); else groups.set(k, { chat: i, rows: [i] });
  }
  const resOf = new Map((res?.rows ?? []).map((r) => [r.id, r]));
  const memory = items.reduce((n, i) => n + (resOf.get(i.id)?.rssBytes ?? 0), 0);
  return (
    <div className="scrollbar-gutter-stable h-0 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain" data-testid="running-page">
      <div ref={columnRef} data-page-column style={{ maxWidth: max }} className="mx-auto flex w-full flex-col gap-6 px-page-gutter pb-12 pt-8">
        <PageHeader testId="running-header" title={C.title} description={items.length > 0 ? C.sum(items.length, memory > 0 ? formatBytes(memory) : null) : C.intro}
          actions={old.length > 0 ? <Button size="sm" variant="secondary" data-testid="running-old" onClick={() => setCleaning(true)}>{C.oldButton(old.length)}</Button> : null} />
        {list === null ? null : list.enabled === false ? <EmptyState variant="page" testId="running-off" icon={Activity} title={C.off} />
          : items.length === 0 ? <EmptyState variant="page" testId="running-empty" icon={Activity} title={C.empty} /> : null}
        {[...groups.entries()].map(([sid, g]) => (
          <section key={sid || 'none'} data-run-chat={sid} className="flex flex-col gap-1">
            <p className="flex min-w-0 items-baseline gap-2 px-3 type-meta text-muted-foreground">
              {g.chat.sessionId && g.chat.projectId && g.chat.startedBy.chatName
                ? <Button look="text" variant="quiet" size="sm" data-testid="running-chat-link" aria-label={`${C.openChat}: ${g.chat.startedBy.chatName}`} className="min-w-0 text-foreground" onClick={() => void actions.openChat(g.chat.projectId!, g.chat.sessionId!)}><Truncate text={g.chat.startedBy.chatName} /></Button>
                : <span className="text-foreground">{C.noChat}</span>}
              {g.chat.project && g.chat.project !== g.chat.startedBy.chatName ? <span className="shrink-0">{g.chat.project}</span> : null}
            </p>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {g.rows.map((i) => <Row key={i.id} item={i} res={resOf.get(i.id)} now={now} onOpen={(url) => open(i, url)} onStop={() => setAsking(i)} />)}
            </ul>
          </section>
        ))}
      </div>
      <Dialog open={asking !== null} onOpenChange={(o) => { if (!o) setAsking(null); }} title={asking ? C.stopAsk(asking.name) : ''} description={asking?.role === 'app' ? C.stopAppBody : C.stopBody} severity="danger">
        <DialogFooter>
          <Button variant="secondary" data-dialog-cancel data-testid="running-keep" onClick={() => setAsking(null)}>{C.stopKeep}</Button>
          <Button variant="danger" solid data-testid="running-confirm" onClick={() => { if (asking) void stop(asking); }}>{C.stopConfirm}</Button>
        </DialogFooter>
      </Dialog>
      {cleaning ? <OldPreviews items={old} now={now} onClose={() => setCleaning(false)} onDone={again} /> : null}
    </div>
  );
}

function Row({ item: i, res, now, onOpen, onStop }: { item: RunItem; res: RunResource | undefined; now: number; onOpen: (url: string) => void; onStop: () => void }) {
  const port = res?.ports[0];
  const more = (res?.ports.length ?? 0) - 1;
  return (
    <li data-run-item={i.id} data-testid="running-row" className="flex min-h-control-lg flex-wrap items-center gap-x-3 px-3 py-1">
      <Tooltip label={hoverOf(i)}><span className="min-w-0 max-w-full flex-1 basis-48 truncate type-ui text-foreground">{i.name}</span></Tooltip>
      <span className="ml-auto flex items-center gap-3 type-meta tabular-nums text-muted-foreground">
        {(res?.open?.length ?? 0) > 0 ? <Tooltip label={C.networkHelp}><span data-testid="running-network" className="text-foreground">{C.network}</span></Tooltip> : null}
        {port !== undefined
          ? <Button look="text" variant="quiet" size="sm" data-testid="running-open" title={res!.ports.map((p) => C.address(p)).join('\n')} aria-label={C.openHelp(port)} onClick={() => onOpen(`http://localhost:${port}/`)}>{C.address(port)}{more > 0 ? ` ${C.morePorts(more)}` : ''}</Button>
          : null}
        <span data-testid="running-facts">{rowFacts(i, res, now).join(' · ')}</span>
        {i.canStop ? <Button size="sm" variant="ghost" data-testid="running-stop" aria-label={`${C.stop} ${i.name}`} onClick={onStop}>{C.stop}</Button> : null}
      </span>
    </li>
  );
}

/** ticket 1912: the one clean-up. The list is what was old when it opened; a tick taken away keeps that one. Each goes through the same single Stop as its row. */
function OldPreviews({ items, now, onClose, onDone }: { items: RunItem[]; now: number; onClose: () => void; onDone: () => void }) {
  const client = useClient();
  const [shown] = useState(items);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const chosen = shown.filter((i) => !keep.has(i.id));
  const go = async (): Promise<void> => {
    setBusy(true);
    const queue = [...chosen];
    let done = 0; let failed = 0;
    await Promise.all(Array.from({ length: V.stopAtOnce }, async () => {
      for (let i = queue.shift(); i; i = queue.shift()) {
        try { const r = await client.call('running.stop', { id: i.id }); if (r.stopped) done += 1; } catch { failed += 1; }
      }
    }));
    toast({ title: C.oldDone(done), ...(failed > 0 ? { description: C.oldFailed(failed), tone: 'error' as const } : { tone: 'neutral' as const }) });
    onDone();
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }} title={C.oldTitle} description={C.oldBody}>
      <ul data-testid="running-old-list" className="flex max-h-[50vh] flex-col px-4 overflow-y-auto overscroll-contain">
        {shown.map((i) => (
          <li key={i.id}>
            <label className="flex min-h-control cursor-pointer items-center gap-2 type-ui">
              <Check checked={!keep.has(i.id)} disabled={busy} aria-label={i.name} onChange={() => setKeep((k) => { const n = new Set(k); if (!n.delete(i.id)) n.add(i.id); return n; })} />
              <span className="min-w-0 flex-1 truncate text-foreground" title={hoverOf(i)}>{i.name}</span>
              <span className="shrink-0 truncate type-meta tabular-nums text-muted-foreground">{[i.project, i.startedAt === null ? null : formatAge(now - i.startedAt)].filter(Boolean).join(' · ')}</span>
            </label>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button variant="secondary" data-dialog-cancel disabled={busy} data-testid="running-old-cancel" onClick={onClose}>{C.oldCancel}</Button>
        <Button variant="primary" data-testid="running-old-confirm" disabled={busy || chosen.length === 0} onClick={() => void go()}>{busy ? C.oldBusy : C.oldConfirm(chosen.length)}</Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * ticket 1792: the one quiet sidebar line "N running", only while N is above 0 (nothing otherwise, and nothing before the host answers). Click opens
 * the page. Plain muted text; never a badge, never amber.
 */
export function RunningFooterLine() {
  const actions = useActions();
  const { list } = useRunList();
  const n = list && list.enabled ? runningOnMac(list.items).length : 0;
  if (n === 0) return null;
  return (
    <Tooltip label={RUN_WATCH.view.copy.footerHelp}>
      <Button look="text" variant="quiet" size="sm" data-testid="running-footer-line" onClick={() => actions.openRunning()} className="mx-2 mb-1 max-w-full justify-start tabular-nums text-muted-foreground">
        {RUN_WATCH.view.copy.footerLine(n)}
      </Button>
    </Tooltip>
  );
}
