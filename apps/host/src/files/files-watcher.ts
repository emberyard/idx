import { constants, statSync, type Stats } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { FILES, type FilesChangedEvent, type FsChange } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

interface Slot { watcher: FSWatcher | null; refs: number; pending: FsChange[]; timer: ReturnType<typeof setTimeout> | null; ready: Promise<void> }
const EVENTS = ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const

export class WatchRootError extends Error {}

async function assertWatchableRoot(root: string): Promise<void> {
  if (!isAbsolute(root)) throw new WatchRootError(`Watch root must be absolute: ${root}`)
  let st
  try { st = await stat(root) } catch (err) {
    throw new WatchRootError(`Cannot watch ${root}: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!st.isDirectory()) throw new WatchRootError(`Cannot watch ${root}: not a directory`)
  try { await access(root, constants.R_OK | constants.X_OK) } catch (err) {
    throw new WatchRootError(`Cannot watch ${root}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Refcounted chokidar watcher per project root, debounced into files.changed events.
 * Known macOS behaviour (measured 2026-10-11, also with bare chokidar 5): a write in the first instants after
 * 'ready' is occasionally (~1-2%) not reported. Callers must load the tree with files.tree after watching, never
 * rely on the watcher alone for the initial state.
 */
export class FilesWatcher {
  readonly #emit: (e: FilesChangedEvent) => void
  readonly #debounceMs: number
  readonly #log: (message: string, extra?: unknown) => void
  readonly #slots = new Map<string, Slot>()

  constructor(
    emit: (e: FilesChangedEvent) => void,
    debounceMs: number = FILES.watchDebounceMs,
    log: (message: string, extra?: unknown) => void = () => {},
  ) {
    this.#emit = emit
    this.#debounceMs = debounceMs
    this.#log = log
  }

  /** Throws (never crashes the host) when the root is relative, missing, unreadable or not a directory. */
  async set(root: string, on: boolean): Promise<{ watching: boolean }> {
    const cur = this.#slots.get(root)
    if (on && !cur) await assertWatchableRoot(root)
    if (on) {
      const again = this.#slots.get(root) // a concurrent call may have registered it during the stat above
      if (again) { again.refs++; await again.ready; return { watching: true } }
      const slot: Slot = { watcher: null, refs: 1, pending: [], timer: null, ready: Promise.resolve() }
      this.#slots.set(root, slot) // registered before any await so concurrent calls share it
      slot.ready = this.#start(root, slot)
      try {
        await slot.ready
      } catch (err) {
        this.#slots.delete(root)
        await slot.watcher?.close()
        throw err
      }
    } else if (cur) {
      cur.refs--
      if (cur.refs <= 0) {
        this.#slots.delete(root)
        if (cur.timer) clearTimeout(cur.timer)
        await cur.ready
        await cur.watcher?.close()
      }
    }
    return { watching: this.#slots.has(root) }
  }

  async closeAll(): Promise<void> {
    const slots = [...this.#slots.values()]
    this.#slots.clear()
    await Promise.all(slots.map(async (s) => { if (s.timer) clearTimeout(s.timer); await s.ready; await s.watcher?.close() }))
  }

  /** Test seam: deliver an error as the platform watcher would. */
  injectErrorForTests(root: string, err: Error): void { this.#slots.get(root)?.watcher?.emit('error', err) }

  async #start(root: string, slot: Slot): Promise<void> {
    const ig = await loadIgnore(root)
    const toRel = (abs: string): string => relative(root, abs).split(sep).join('/')
    const w = watch(root, {
      ignoreInitial: true,
      ignored: (abs: string, stats?: Stats) => {
        const rel = toRel(abs)
        if (rel === '') return false
        // FIFOs, sockets and devices are never watched: fs.watch on a FIFO with no writer blocks the main thread
        // forever (Node 22 / macOS). chokidar passes stats for scanned and newly added entries; when it does not,
        // stat ourselves (stat never opens the entry). A path that cannot be stat'ed is skipped.
        const st = stats ?? statSync(abs, { throwIfNoEntry: false })
        if (st === undefined) return true
        if (!st.isFile() && !st.isDirectory()) return true
        return isIgnored(ig, rel, st.isDirectory())
      },
    })
    slot.watcher = w
    // An unreadable subfolder (EACCES) or a vanished root must never throw out of the host: surface it instead.
    w.on('error', (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      this.#log(`files watcher error under ${root}`, err)
      this.#emit({ root, changes: [], error: message })
    })
    for (const type of EVENTS) {
      w.on(type, (abs: string) => {
        slot.pending.push({ type, path: toRel(abs) })
        if (!slot.timer) {
          slot.timer = setTimeout(() => {
            slot.timer = null
            const changes = slot.pending.splice(0)
            if (changes.length > 0) this.#emit({ root, changes })
          }, this.#debounceMs)
        }
      })
    }
    await new Promise<void>((r) => { w.once('ready', () => r()) })
  }
}
