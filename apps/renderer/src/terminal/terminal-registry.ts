// STUB: replaced by subsystem E at merge (apps/renderer/src/terminal/terminal-registry.ts).
// Signature-compatible subset of E's TerminalRegistry. Never calls fit() or resizes a PTY.
import type { TerminalTransport } from './transport.js';
import type { TerminalAppearance } from './xterm-appearance.js';

/** Mirror of E's `TerminalOpenParamsInput` (from `@idx/protocol` after merge). */
export interface StubTerminalOpenParams {
  terminalId?: string;
  projectId: string;
  cwd: string;
  cols: number;
  rows: number;
  profileId?: string;
  launch?:
    | { type: 'shell' }
    | { type: 'claude'; resumeId?: string; remoteControl?: boolean }
    | { type: 'claude-handoff'; sessionId: string; remoteControl?: boolean }
    | { type: 'command'; file: string; args: string[] };
}

export interface RegistryDeps { transport: TerminalTransport }

export class TerminalRegistry {
  readonly #deps: RegistryDeps;
  readonly #open = new Set<string>();
  #nextLease = 1;
  constructor(deps: RegistryDeps) { this.#deps = deps; }
  has(id: string): boolean { return this.#open.has(id); }
  async attach(_container: HTMLElement, p: StubTerminalOpenParams & { terminalId: string }): Promise<{ terminalId: string; lease: number }> {
    if (!this.#open.has(p.terminalId)) {
      this.#open.add(p.terminalId);
      await this.#deps.transport.open(p);
    }
    return { terminalId: p.terminalId, lease: this.#nextLease++ };
  }
  detach(_id: string, _lease: number): void {}
  fitAndSync(_id: string): void {}
  applyAppearance(_a: TerminalAppearance): void {}
  dispose(id: string): void {
    if (this.#open.delete(id)) this.#deps.transport.close(id);
  }
}
