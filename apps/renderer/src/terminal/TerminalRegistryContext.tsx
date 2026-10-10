// STUB: replaced by subsystem E at merge (same exports).
import { createContext, type ReactNode, useContext } from 'react';
import type { TerminalRegistry } from './terminal-registry.js';

const Ctx = createContext<TerminalRegistry | null>(null);

export function TerminalRegistryProvider({ registry, children }: { registry: TerminalRegistry; children: ReactNode }) {
  return <Ctx.Provider value={registry}>{children}</Ctx.Provider>;
}

export function useTerminalRegistry(): TerminalRegistry {
  const r = useContext(Ctx);
  if (!r) throw new Error('TerminalRegistryProvider missing');
  return r;
}
