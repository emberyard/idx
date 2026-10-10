// STUB: replaced by subsystem E at merge (xterm 6 + WebGL/DOM renderer + fonts gate + token appearance).
import { TerminalRegistry } from './terminal-registry.js';
import { createRpcTransport, type HostClient } from './transport.js';

export function createDefaultRegistry(client: HostClient): TerminalRegistry {
  return new TerminalRegistry({ transport: createRpcTransport(client) });
}
