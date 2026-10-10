// STUB: replaced by subsystem E at merge (apps/renderer/src/terminal/transport.ts).
import type { StubTerminalOpenParams } from './terminal-registry.js';

export interface TerminalTransport {
  open(p: StubTerminalOpenParams): Promise<unknown>;
  write(terminalId: string, data: string): void;
  close(terminalId: string): void;
}

/** E's structural client shape (untyped call/on). The renderer adapts its HostClient to it at the root. */
export interface HostClient {
  call(method: string, params: unknown): Promise<unknown>;
  on(event: string, cb: (payload: unknown) => void): () => void;
}

export function createRpcTransport(client: HostClient): TerminalTransport {
  const fire = (method: string, params: unknown): void => { void client.call(method, params).catch(() => {}); };
  return {
    open: (p) => client.call('terminal.open', p),
    write: (terminalId, data) => fire('terminal.write', { terminalId, data }),
    close: (terminalId) => fire('terminal.close', { terminalId }),
  };
}
