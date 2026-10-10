import { TerminalDataEventSchema, TerminalOpenResultSchema, type TerminalDataEvent, type TerminalOpenParamsInput, type TerminalOpenResult } from '@idx/protocol'

export interface TerminalTransport {
  open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult>
  write(terminalId: string, data: string): void
  resize(terminalId: string, cols: number, rows: number): void
  close(terminalId: string): void
  onData(terminalId: string, cb: (e: TerminalDataEvent) => void): () => void
}

/** Plan C's client, adapted to this shape (see "Assumed interfaces" #6). */
export interface HostClient {
  call(method: string, params: unknown): Promise<unknown>
  on(event: string, cb: (payload: unknown) => void): () => void
}

export function createRpcTransport(client: HostClient): TerminalTransport {
  const subs = new Map<string, Set<(e: TerminalDataEvent) => void>>()
  client.on('terminal.data', (raw) => {
    const e = TerminalDataEventSchema.parse(raw)
    for (const cb of subs.get(e.terminalId) ?? []) cb(e)
  })
  const fire = (method: string, params: unknown): void => { void client.call(method, params).catch(() => {}) }
  return {
    open: async (p) => TerminalOpenResultSchema.parse(await client.call('terminal.open', p)),
    write: (terminalId, data) => fire('terminal.write', { terminalId, data }),
    resize: (terminalId, cols, rows) => fire('terminal.resize', { terminalId, cols, rows }),
    close: (terminalId) => fire('terminal.close', { terminalId }),
    onData: (terminalId, cb) => {
      const set = subs.get(terminalId) ?? new Set()
      set.add(cb); subs.set(terminalId, set)
      return () => { set.delete(cb) }
    },
  }
}
