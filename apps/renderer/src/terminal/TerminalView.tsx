// STUB: replaced by subsystem E at merge (xterm view; geometry only via registry.fitAndSync).
import { useEffect, useRef } from 'react';
import type { StubTerminalOpenParams } from './terminal-registry.js';
import { useTerminalRegistry } from './TerminalRegistryContext.js';

export interface TerminalViewProps {
  terminalId: string;
  open: Omit<StubTerminalOpenParams, 'terminalId'>;
  visible: boolean;
}

export function TerminalView({ terminalId, open, visible }: TerminalViewProps) {
  const registry = useTerminalRegistry();
  const ref = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const el = ref.current;
    if (!el || !visible) return;
    let lease: number | null = null;
    void registry.attach(el, { ...openRef.current, terminalId }).then((r) => { lease = r.lease; });
    return () => { if (lease !== null) registry.detach(terminalId, lease); };
  }, [registry, terminalId, visible]);
  return (
    <div data-testid="terminal-view" className="relative h-full w-full bg-well">
      <div ref={ref} className="h-full w-full" />
    </div>
  );
}
