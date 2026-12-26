import { RENDERER, WORDS } from '#config';
import { Clock } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { HostClient } from '../host/rpc';
import { type ReconnectingHostClient, untypedClient } from '../host/client';
import { preload } from '../host/preload';
import { useNeedsYouList } from '../store/attention';
import { useClient, useIdx } from '../store/context';
import { isRunning, sessionLabel } from '../store/selectors';
import { Button, Dialog, DialogFooter, toast, Tooltip } from '../ui';
import { railProps } from '../ui/attentionVisual';
import { compactTime } from '../lib/format';
import { useEngine, useEngineWatch } from './engine';

const E = WORDS.engine;
/** The toast for a page with no message box: the same facts in one sentence. */
const words = (down: 'silent' | 'closed'): string => (down === 'silent' ? RENDERER.engine.silent : RENDERER.engine.closed);

/** Whether this window's service is the one on this Mac (only that one can be restarted, and restarts by itself). */
function useLocalService(): boolean {
  const [local, setLocal] = useState(false);
  useEffect(() => {
    let live = true;
    const hosts = preload().hosts;
    if (!hosts) setLocal(true);
    else void hosts.current().then((h) => { if (live) setLocal(!h.remote); }, () => undefined);
    return () => { live = false; };
  }, []);
  return local;
}

/** ticket 2023: offered only for a silent service on this Mac: the app restarts the one it runs, and only if that one is silent for it too. */
function Restart() {
  const local = useLocalService();
  const [asking, setAsking] = useState(false);
  const restart = preload().restartSilentHost;
  if (!local || !restart) return null;
  const run = () => { setAsking(false); void restart().then((done) => { if (!done) toast({ title: RENDERER.engine.answered }); }); };
  return (
    <>
      <Tooltip label={RENDERER.engine.restartHint}>
        <Button size="sm" variant="secondary" look="card" data-engine-restart onClick={() => setAsking(true)}>{E.restartNow}</Button>
      </Tooltip>
      {asking ? <ConfirmRestart onCancel={() => setAsking(false)} onConfirm={run} /> : null}
    </>
  );
}
/** Restarting cuts what is running, so it asks and names what this window knows of. Keep waiting is focused; it closes by itself once the service answers. */
function ConfirmRestart({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const running = useIdx(useShallow((s) => Object.values(s.sessions).filter((x) => !x.archived && isRunning(s, x)).map((x) => x.id)));
  const waiting = useNeedsYouList();
  const sessions = useIdx((s) => s.sessions);
  const ids = [...new Set([...running, ...waiting.map((w) => w.sessionId)])];
  const keep = useRef<HTMLButtonElement>(null);
  const c = RENDERER.engine;
  return (
    <Dialog open severity="danger" onOpenChange={(o) => { if (!o) onCancel(); }} title={c.restartTitle} description={c.restartBody} initialFocusRef={keep}>
      <div data-testid="restart-service-confirm">
        {ids.length > 0 ? (
          <div className="flex flex-col gap-1 px-4 pt-4 text-sm text-muted-foreground">
            <p>{c.restartSeen}</p>
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-foreground">
              {ids.map((id) => sessions[id] ? <Tooltip key={id} bare label={sessionLabel(sessions[id])}><li className="truncate">{sessionLabel(sessions[id])}</li></Tooltip> : null)}
            </ul>
          </div>
        ) : null}
        <DialogFooter>
          <Button ref={keep} variant="secondary" onClick={onCancel}>{c.restartKeep}</Button>
          <Button variant="danger" data-engine-restart-confirm onClick={onConfirm}>{c.restart}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  );
}

/** Whole seconds since the service stopped answering, ticking while the line is up. */
function useSecondsSince(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since]);
  return Math.max(0, Math.floor((now - since) / 1000));
}

/** One slot joined to the top of the message box: what is wrong, what waits, and the one thing to press. */
function EngineSlot({ down }: { down: 'silent' | 'closed' }) {
  const since = useEngine((s) => s.since);
  const sec = useSecondsSince(since);
  const local = useLocalService();
  const client = useClient();
  const after = RENDERER.engine.restartsAfterSec;
  // Only the app's own service on this Mac restarts by itself, and past that time the promise is no longer made.
  const detail = [...(down === 'closed' ? [E.waits] : [local && sec < after ? E.restartsBySelf(after, sec) : null, E.unknownWork]), E.statesAsOf(compactTime(since, since).replace(/^\D+/, ''))].filter(Boolean).join(' ');
  return (
    <div data-engine-slot {...railProps('needs')} className="-mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-t-xl border border-b-0 border-separator bg-card px-4 pb-3 pt-2">
      <Clock aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
      <p data-testid="engine-line" data-engine={down} className="min-w-0 text-sm font-semibold text-foreground">{down === 'silent' ? E.silent : E.reconnecting(sec)}</p>
      {/* Said once: the counting seconds are not read out again and again. */}
      <span role="status" className="sr-only">{words(down)}</span>
      <p data-engine-detail className="min-w-0 flex-1 basis-56 type-meta text-subtle-foreground">{detail}</p>
      {down === 'silent' ? <Restart /> : <Button size="sm" variant="secondary" look="card" data-engine-retry onClick={() => (client as Partial<ReconnectingHostClient>).retryNow?.()}>{E.tryNow}</Button>}
    </div>
  );
}

/** The one line above the message box while the background service cannot be talked to. It goes by itself. */
export function EngineLine() {
  const id = useId();
  useEffect(() => {
    useEngine.setState((s) => ({ boxes: [...s.boxes, id] }));
    return () => useEngine.setState((s) => ({ boxes: s.boxes.filter((b) => b !== id) }));
  }, [id]);
  const down = useEngine((s) => (s.boxes[0] === id ? s.down : null));
  return down ? <EngineSlot down={down} /> : null;
}

/** Mounted once per window: watches the service, and says the same line on a page that has no message box. */
export function EngineWatch({ client, connection }: { client: HostClient; connection: Parameters<typeof useEngineWatch>[0] }) {
  const ping = useCallback(() => untypedClient(client).call('host.ping', {}), [client]);
  useEngineWatch(connection, ping);
  // Nothing on screen is live meanwhile: the marks and limit figures say so by losing their colour (styles.css `data-last-known`).
  const lost = useEngine((s) => s.down !== null);
  useEffect(() => { document.documentElement.toggleAttribute('data-last-known', lost); return () => document.documentElement.removeAttribute('data-last-known'); }, [lost]);
  const down = useEngine((s) => (s.boxes.length === 0 ? s.down : null));
  return down ? (
    <div role="status" aria-live="polite" data-testid="engine-line" data-engine={down} className="fixed bottom-3 left-1/2 layer-toast -translate-x-1/2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-foreground">
      {words(down)}
      {down === 'silent' ? <span className="ml-2"><Restart /></span> : null}
    </div>
  ) : null;
}
