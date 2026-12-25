import { RENDERER } from '#config';
import { useCallback, useEffect, useId } from 'react';
import type { HostClient } from '../host/rpc';
import { untypedClient } from '../host/client';
import { useEngine, useEngineWatch } from './engine';

const words = (down: 'silent' | 'closed'): string => (down === 'silent' ? RENDERER.engine.silent : RENDERER.engine.closed);

/** The one line above the message box while the background service cannot be talked to. It goes by itself. */
export function EngineLine() {
  const id = useId();
  useEffect(() => {
    useEngine.setState((s) => ({ boxes: [...s.boxes, id] }));
    return () => useEngine.setState((s) => ({ boxes: s.boxes.filter((b) => b !== id) }));
  }, [id]);
  const down = useEngine((s) => (s.boxes[0] === id ? s.down : null));
  return down ? <p role="status" data-testid="engine-line" data-engine={down} className="mb-2 px-1 type-meta text-foreground">{words(down)}</p> : null;
}

/** Mounted once per window: watches the service, and says the same line on a page that has no message box. */
export function EngineWatch({ client, connection }: { client: HostClient; connection: Parameters<typeof useEngineWatch>[0] }) {
  const ping = useCallback(() => untypedClient(client).call('host.ping', {}), [client]);
  useEngineWatch(connection, ping);
  const down = useEngine((s) => (s.boxes.length === 0 ? s.down : null));
  return down ? (
    <div role="status" aria-live="polite" data-testid="engine-line" data-engine={down} className="fixed bottom-3 left-1/2 layer-toast -translate-x-1/2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-foreground">
      {words(down)}
    </div>
  ) : null;
}
