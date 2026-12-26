import type { RpcClient } from '@idx/protocol/rpc'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'

/** Everything the host tells one terminal's views, in arrival order. */
export type TerminalStreamEvent =
  | { type: 'data'; offset: number; data: string }
  /** `closed`: some window called terminal.close; every view drops the terminal. */
  | { type: 'exit'; exitCode: number | null; signal?: number | undefined; closed?: boolean | undefined }
  /** The PTY's size changed (any window may have caused it): the new host-known size. */
  | { type: 'resized'; cols: number; rows: number }

export interface TerminalTransport {
  open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult>
  /** ticket 1862: a rejection with NotFound means the host has no such terminal. */
  write(terminalId: string, data: string): void | Promise<unknown>
  resize(terminalId: string, cols: number, rows: number): void
  close(terminalId: string): void
  /** ticket 69: run a restored tab's saved launch again (Run again / Resume); never automatic. */
  rerun(terminalId: string, again?: boolean): Promise<void>
  /** ticket 321: the host drops its replay buffer too. */
  clear?(terminalId: string): void
  onEvent(terminalId: string, cb: (e: TerminalStreamEvent) => void): () => void
  /** ticket 1862: the host connection dropped or came back. */
  onConnection?(cb: (s: 'connecting' | 'open' | 'closed') => void): () => void
}

/** The protocol client (`createRpcClient`), which validates against the same schemas as the host. */
export type HostClient = Pick<RpcClient, 'call' | 'on'> & { onStatus?(cb: (s: 'connecting' | 'open' | 'closed') => void): () => void }

export function createRpcTransport(client: HostClient): TerminalTransport {
  const subs = new Map<string, Set<(e: TerminalStreamEvent) => void>>()
  const fan = (terminalId: string, e: TerminalStreamEvent): void => { for (const cb of subs.get(terminalId) ?? []) cb(e) }
  client.on('terminal.data', (p) => fan(p.terminalId, { type: 'data', offset: p.offset, data: p.data }))
  client.on('terminal.exit', (p) => fan(p.terminalId, { type: 'exit', exitCode: p.exitCode, signal: p.signal, closed: p.closed }))
  client.on('terminal.resized', (p) => fan(p.terminalId, { type: 'resized', cols: p.cols, rows: p.rows }))
  const fire = (call: Promise<unknown>): void => { void call.catch(() => {}) }
  return {
    open: (p) => client.call('terminal.open', p),
    write: (terminalId, data) => client.call('terminal.write', { terminalId, data }),
    ...(client.onStatus ? { onConnection: (cb: (s: 'connecting' | 'open' | 'closed') => void) => client.onStatus!(cb) } : {}),
    resize: (terminalId, cols, rows) => fire(client.call('terminal.resize', { terminalId, cols, rows })),
    close: (terminalId) => fire(client.call('terminal.close', { terminalId })),
    clear: (terminalId) => fire(client.call('terminal.clear', { terminalId })),
    rerun: async (terminalId, again) => { await client.call('terminal.rerun', { terminalId, ...(again ? { again } : {}) }) },
    onEvent: (terminalId, cb) => {
      const set = subs.get(terminalId) ?? new Set()
      set.add(cb); subs.set(terminalId, set)
      return () => { set.delete(cb) }
    },
  }
}
