import type { Disposable, PtyExit, PtyLike, SpawnFn, SpawnRequest } from './spawn.js'

/** In-memory PTY for host/adapter tests (exported as @idx/salvage-pty/testing). */
export class FakePty implements PtyLike {
  static spawned: FakePty[] = []
  static reset(): void { FakePty.spawned = [] }
  static spawn: SpawnFn = (req) => new FakePty(req)

  readonly pid = 4242
  readonly req: SpawnRequest
  written: string[] = []
  sizes: Array<[number, number]> = []
  killed = false
  readonly #data = new Set<(d: string) => void>()
  readonly #exit = new Set<(e: PtyExit) => void>()

  constructor(req: SpawnRequest) { this.req = req; FakePty.spawned.push(this) }
  write(d: string): void { this.written.push(d) }
  resize(c: number, r: number): void { this.sizes.push([c, r]) }
  kill(): void { this.killed = true }
  onData(cb: (d: string) => void): Disposable { this.#data.add(cb); return { dispose: () => { this.#data.delete(cb) } } }
  onExit(cb: (e: PtyExit) => void): Disposable { this.#exit.add(cb); return { dispose: () => { this.#exit.delete(cb) } } }
  emitData(d: string): void { for (const cb of this.#data) cb(d) }
  emitExit(code: number): void { for (const cb of this.#exit) cb({ exitCode: code }) }
}
