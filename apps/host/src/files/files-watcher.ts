import { relative, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { FILES, type FilesChangedEvent, type FsChange } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

interface Slot { watcher: FSWatcher | null; refs: number; pending: FsChange[]; timer: ReturnType<typeof setTimeout> | null; ready: Promise<void> }
const EVENTS = ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const

/**
 * Refcounted chokidar watcher per project root, debounced into files.changed events.
 * Known macOS behaviour (measured 2026-10-11, also with bare chokidar 5): a write in the first instants after
 * 'ready' is occasionally (~1-2%) not reported. Callers must load the tree with files.tree after watching, never
 * rely on the watcher alone for the initial state.
 */
export class FilesWatcher {
  readonly #emit: (e: FilesChangedEvent) => void
  readonly #debounceMs: number
  readonly #slots = new Map<string, Slot>()

  constructor(emit: (e: FilesChangedEvent) => void, debounceMs: number = FILES.watchDebounceMs) {
    this.#emit = emit
    this.#debounceMs = debounceMs
  }

  async set(root: string, on: boolean): Promise<{ watching: boolean }> {
    const cur = this.#slots.get(root)
    if (on) {
      if (cur) { cur.refs++; await cur.ready; return { watching: true } }
      const slot: Slot = { watcher: null, refs: 1, pending: [], timer: null, ready: Promise.resolve() }
      this.#slots.set(root, slot) // registered before any await so concurrent calls share it
      slot.ready = this.#start(root, slot)
      await slot.ready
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

  async #start(root: string, slot: Slot): Promise<void> {
    const ig = await loadIgnore(root)
    const toRel = (abs: string): string => relative(root, abs).split(sep).join('/')
    const w = watch(root, {
      ignoreInitial: true,
      ignored: (abs: string, stats?: { isDirectory(): boolean }) => {
        const rel = toRel(abs)
        return rel !== '' && isIgnored(ig, rel, stats?.isDirectory() ?? false)
      },
    })
    slot.watcher = w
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
