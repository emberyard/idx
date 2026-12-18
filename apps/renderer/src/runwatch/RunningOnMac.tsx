import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { runAge, runningOnMac, type RunItem, type RunResource, type RunResources } from '@idx/protocol/run-watch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBytes } from '../lib/format';
import { useActions, useClient } from '../store/context';
import { Activity } from 'lucide-react';
import { usePageColumn } from '../shell/pageFrame';
import { Button, Dialog, DialogFooter, EmptyState, PageHeader, Tooltip, toast, Truncate } from '../ui';
import { useRunList } from './useRunList';

const C = RUN_WATCH.view.copy;

/** One line of facts for a running program: who started it, port, how long, processor, memory, long-run word. Pure, so a test reads it. A figure the host could not read is left out. */
export function rowFacts(i: RunItem, res: RunResource | undefined, now: number): string[] {
  const long = i.flags.some((f) => f.rule === 'long');
  return [
    ...(res && res.ports.length > 0 ? [res.ports.map((p) => C.port(p)).join(', ')] : []),
    ...(i.startedAt !== null ? [C.running(runAge(Math.max(0, now - i.startedAt)))] : []),
    ...(res && res.cpuPct !== null ? [C.cpu(res.cpuPct)] : []),
    ...(res && res.rssBytes !== null ? [formatBytes(res.rssBytes)] : []),
    ...(long ? [C.longRun] : []),
  ];
}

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
 * ticket 1792: "Running on this Mac". The background programs chats started (background shells, detached jobs and agents), one calm row each: the
 * command, the chat that started it (click opens it), port, how long, processor and memory of its known pid. A long run is a quiet word, never
 * amber. Stop asks once, then stops that one program; nothing here stops anything by itself.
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
  const busy = useRef(new Set<string>());
  useEffect(() => {
    const t = window.setInterval(() => { setNow(Date.now()); setVersion((n) => n + 1); }, RUN_WATCH.view.refreshMs);
    return () => window.clearInterval(t);
  }, []);
  const stop = useCallback(async (i: RunItem) => {
    if (busy.current.has(i.id)) return;
    busy.current.add(i.id);
    try {
      const r = await client.call('running.stop', { id: i.id });
      toast({ title: r.stopped ? C.stopped : C.notRunning, tone: 'neutral' });
    } catch (e) {
      toast({ title: C.stopFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally { busy.current.delete(i.id); setAsking(null); reload(); setVersion((n) => n + 1); }
  }, [client, reload]);

  const items = list && list.enabled ? runningOnMac(list.items) : [];
  const byProject = new Map<string, { name: string; rows: RunItem[] }>();
  for (const i of items) {
    const k = i.projectId ?? '';
    const g = byProject.get(k) ?? { name: i.project ?? C.projectNone, rows: [] };
    g.rows.push(i);
    byProject.set(k, g);
  }
  const resOf = new Map((res?.rows ?? []).map((r) => [r.id, r]));
  return (
    <div className="scrollbar-gutter-stable h-0 min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain" data-testid="running-page">
      <div ref={columnRef} data-page-column style={{ maxWidth: max }} className="mx-auto flex w-full flex-col gap-4 px-page-gutter pb-12 pt-8">
        <PageHeader testId="running-header" title={C.title} description={C.intro} />
        {list === null ? null : list.enabled === false ? <EmptyState variant="page" testId="running-off" icon={Activity} title={C.off} />
          : items.length === 0 ? <EmptyState variant="page" testId="running-empty" icon={Activity} title={C.empty} /> : null}
        {[...byProject.entries()].map(([pid, g]) => (
          <section key={pid || 'none'} data-run-project={pid} className="flex flex-col gap-1">
            <p className="group-label text-muted-foreground">{g.name}</p>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {g.rows.map((i) => (
                <li key={i.id} data-run-item={i.id} data-testid="running-row" className="flex items-center gap-3 px-3 py-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Truncate text={i.name} className="font-mono text-sm" />
                    <p className="type-meta flex flex-wrap items-baseline gap-x-1 text-muted-foreground">
                      <span>{C.startedBy}</span>
                      {i.sessionId && i.projectId
                        ? <Button look="text" variant="quiet" size="sm" data-testid="running-chat-link" aria-label={`${C.openChat}: ${i.startedBy.chatName ?? ''}`} className="inline-flex min-w-0 text-foreground underline underline-offset-2" onClick={() => void actions.openChat(i.projectId!, i.sessionId!)}>{i.startedBy.chatName ?? C.noChat}</Button>
                        : <span>{C.noChat}</span>}
                      <span data-testid="running-facts">{rowFacts(i, resOf.get(i.id), now).map((f) => `· ${f}`).join(' ')}</span>
                    </p>
                  </div>
                  {i.canStop ? <Button size="sm" variant="ghost" data-testid="running-stop" aria-label={`${C.stop} ${i.name}`} onClick={() => setAsking(i)}>{C.stop}</Button> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Dialog open={asking !== null} onOpenChange={(o) => { if (!o) setAsking(null); }} title={asking ? C.stopAsk(asking.name) : ''} description={C.stopBody} severity="danger">
        <DialogFooter>
          <Button variant="secondary" data-dialog-cancel data-testid="running-keep" onClick={() => setAsking(null)}>{C.stopKeep}</Button>
          <Button variant="danger" solid data-testid="running-confirm" onClick={() => { if (asking) void stop(asking); }}>{C.stopConfirm}</Button>
        </DialogFooter>
      </Dialog>
    </div>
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
