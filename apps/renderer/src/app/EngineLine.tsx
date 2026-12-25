import { RENDERER } from '#config';
import { useCallback, useEffect, useId, useState } from 'react';
import type { HostClient } from '../host/rpc';
import { untypedClient } from '../host/client';
import { preload } from '../host/preload';
import { Button, toast, Tooltip } from '../ui';
import { useEngine, useEngineWatch } from './engine';

const words = (down: 'silent' | 'closed'): string => (down === 'silent' ? RENDERER.engine.silent : RENDERER.engine.closed);

/** ticket 2023: offered only for a silent service on this Mac: the app restarts the one it runs, and only if that one is silent for it too. */
function Restart() {
  const [local, setLocal] = useState(false);
  useEffect(() => {
    let live = true;
    const hosts = preload().hosts;
    if (!hosts) setLocal(true);
    else void hosts.current().then((h) => { if (live) setLocal(!h.remote); }, () => undefined);
    return () => { live = false; };
  }, []);
  const restart = preload().restartSilentHost;
  if (!local || !restart) return null;
  return (
    <Tooltip label={RENDERER.engine.restartHint}>
      <Button size="sm" variant="secondary" data-engine-restart onClick={() => void restart().then((done) => { if (!done) toast({ title: RENDERER.engine.answered }); })}>{RENDERER.engine.restart}</Button>
    </Tooltip>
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
  return down ? (
    <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2 px-1">
      <p role="status" data-testid="engine-line" data-engine={down} className="min-w-0 type-meta text-foreground">{words(down)}</p>
      {down === 'silent' ? <Restart /> : null}
    </div>
  ) : null;
}

/** Mounted once per window: watches the service, and says the same line on a page that has no message box. */
export function EngineWatch({ client, connection }: { client: HostClient; connection: Parameters<typeof useEngineWatch>[0] }) {
  const ping = useCallback(() => untypedClient(client).call('host.ping', {}), [client]);
  useEngineWatch(connection, ping);
  const down = useEngine((s) => (s.boxes.length === 0 ? s.down : null));
  return down ? (
    <div role="status" aria-live="polite" data-testid="engine-line" data-engine={down} className="fixed bottom-3 left-1/2 layer-toast -translate-x-1/2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-foreground">
      {words(down)}
      {down === 'silent' ? <span className="ml-2"><Restart /></span> : null}
    </div>
  ) : null;
}
