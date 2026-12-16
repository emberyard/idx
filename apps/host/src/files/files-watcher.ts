import { constants, lstatSync, readdirSync, watch, type FSWatcher } from 'node:fs'
import { access, lstat, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { FILES, type FilesChangedEvent, type FilesWatchState, type FsChange } from '@idx/protocol'
import { isHidden, isIgnored, loadIgnore, type GitIgnore } from './ignore.js'

type Fallback = 'budget' | 'emfile' | null
interface Slot {
  refs: number
  ig: GitIgnore | null
  /** Folders each view (owner) has open; the union is what gets watched, shallowest first, up to the budget. */
  owners: Map<string, Set<string>>
  /** One non-recursive fs.watch per folder ('' = the project root). */
  dirs: Map<string, FSWatcher>
  fallback: Fallback
  pending: Map<string, 'rename' | 'change'>
  /** Folder → child name → mtime. A coalesced FSEvents callback often has no filename, or says `change` for a create. */
  seen: Map<string, Map<string, number>>
  dirty: Set<string>
  /** A stat that missed the file (the event beat the directory entry). Tried once more on the next debounce. */
  missed: Set<string>
  /** EMFILE while opening the root watch. Retried a few times; a full table falls back. */
  rootTries: number
  timer: ReturnType<typeof setTimeout> | null
  /** Rate-limited warnings: when the last one went out and how many were swallowed since. */
  lastWarnAt: number
  swallowed: number
  closed: boolean
}

export class WatchRootError extends Error {}

const DEFAULT_OWNER = ''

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

function readListing(abs: string): Map<string, number> {
  const out = new Map<string, number>()
  let names: string[]
  try { names = readdirSync(abs) } catch { return out }
  for (const name of names) {
    try { out.set(name, lstatSync(join(abs, name)).mtimeMs) } catch { /* gone between readdir and lstat */ }
  }
  return out
}

const isFdExhaustion = (err: unknown): boolean => {
  const code = (err as { code?: unknown } | null)?.code
  return code === 'EMFILE' || code === 'ENFILE' || code === 'ENOSPC'
}

export interface FilesWatcherOptions {
  /** Most folders watched per project (one file handle each). Past it the project falls back to refresh-on-open. */
  budget?: number | undefined
  /** At most one warning per project per this many ms; the next one carries the count swallowed meanwhile. */
  logMinIntervalMs?: number | undefined
  now?: (() => number) | undefined
  /** The platform watch function. Tests inject a fake emitter so they never wait on macOS FSEvents timing. */
  watch?: typeof watch | undefined
}

/**
 * IDX-512. Refcounted watcher per project root, debounced into files.changed events.
 *
 * It never watches the whole tree. The old chokidar watcher on the whole root held one kqueue handle per FILE (measured: 263 handles
 * in a host limited to 256, 55k-folder fixture) and took over a minute to start; a GUI app inherits launchd's 256. It watches the
 * project root level plus the folders the Files panel has open (`setDirs`), one non-recursive fs.watch each (a directory watch costs
 * no handle on macOS, measured 200 watchers = 0 extra; it costs OS-side work, hence the budget), under a hard budget (FILES.watchDirBudget). Over the budget, or on the first EMFILE, it switches that project to the fallback: no live
 * watching beyond what is already open, and the panel refreshes a folder when it is opened and when the window gets focus.
 * Callers must always load a folder with files.tree after watching; the watcher alone is never the initial state.
 */
export class FilesWatcher {
  readonly #emit: (e: FilesChangedEvent) => void
  readonly #debounceMs: number
  readonly #log: (message: string, extra?: unknown) => void
  readonly #budget: number
  readonly #logMinMs: number
  readonly #now: () => number
  readonly #watch: typeof watch
  readonly #slots = new Map<string, Slot>()

  constructor(
    emit: (e: FilesChangedEvent) => void,
    debounceMs: number = FILES.watchDebounceMs,
    log: (message: string, extra?: unknown) => void = () => {},
    o: FilesWatcherOptions = {},
  ) {
    this.#emit = emit
    this.#debounceMs = debounceMs
    this.#log = log
    this.#budget = o.budget ?? FILES.watchDirBudget
    this.#logMinMs = o.logMinIntervalMs ?? FILES.watchLogMinIntervalMs
    this.#now = o.now ?? Date.now
    this.#watch = o.watch ?? watch
  }

  /** Throws (never crashes the host) when the root is relative, missing, unreadable or not a directory. */
  async set(root: string, on: boolean, owner: string = DEFAULT_OWNER): Promise<FilesWatchState> {
    const cur = this.#slots.get(root)
    if (on) {
      if (!cur) await assertWatchableRoot(root)
      const again = this.#slots.get(root) // a concurrent call may have registered it during the stat above
      if (again) { again.refs++; return this.#state(again) }
      const slot: Slot = {
        refs: 1, ig: null, owners: new Map(), dirs: new Map(), fallback: null, pending: new Map(),
        seen: new Map(), dirty: new Set(), missed: new Set(), rootTries: 0, timer: null,
        lastWarnAt: Number.NEGATIVE_INFINITY, swallowed: 0, closed: false,
      }
      this.#slots.set(root, slot) // registered before any await so concurrent calls share it
      try { slot.ig = await loadIgnore(root) } catch (err) { this.#slots.delete(root); throw err }
      this.#reconcile(root, slot)
      return this.#state(slot)
    }
    if (cur) {
      cur.owners.delete(owner)
      cur.refs--
      if (cur.refs <= 0) this.#close(root, cur)
      else this.#reconcile(root, cur)
    }
    const left = this.#slots.get(root)
    return left ? this.#state(left) : { watching: false, watched: 0, budget: this.#budget, fallback: null }
  }

  /** The folders (project-relative, no trailing slash) this view has open. Replaces that view's previous set. */
  setDirs(root: string, owner: string, dirs: readonly string[]): FilesWatchState {
    const slot = this.#slots.get(root)
    if (!slot) return { watching: false, watched: 0, budget: this.#budget, fallback: null }
    slot.owners.set(owner, new Set(dirs.map((d) => d.replace(/\/+$/, '')).filter((d) => d !== '')))
    this.#reconcile(root, slot)
    return this.#state(slot)
  }

  async closeAll(): Promise<void> {
    for (const [root, slot] of [...this.#slots]) this.#close(root, slot)
  }

  /** Test seam: deliver an error as the platform watcher would. */
  injectErrorForTests(root: string, err: Error): void { this.#slots.get(root)?.dirs.get('')?.emit('error', err) }
  /** Test seam: how many file handles this root's watchers hold. */
  watchedCountForTests(root: string): number { return this.#slots.get(root)?.dirs.size ?? 0 }

  #state(slot: Slot): FilesWatchState {
    return { watching: !slot.closed, watched: slot.dirs.size, budget: this.#budget, fallback: slot.fallback }
  }

  #close(root: string, slot: Slot): void {
    slot.closed = true
    this.#slots.delete(root)
    if (slot.timer) clearTimeout(slot.timer)
    for (const w of slot.dirs.values()) w.close()
    slot.dirs.clear()
  }

  /** At most one warning per interval per project; the next one says how many were held back. Never a flood. */
  #warn(slot: Slot, message: string, extra?: unknown): boolean {
    const t = this.#now()
    if (t - slot.lastWarnAt < this.#logMinMs) { slot.swallowed++; return false }
    const n = slot.swallowed
    slot.swallowed = 0
    slot.lastWarnAt = t
    this.#log(n > 0 ? `${message} (${n} similar warning(s) held back)` : message, extra)
    return true
  }

  /** First EMFILE (or out of budget): keep what is open, stop adding, tell the panel once. */
  #enterFallback(root: string, slot: Slot, why: 'budget' | 'emfile', err?: unknown): void {
    if (slot.fallback === 'emfile' || (slot.fallback === 'budget' && why === 'budget')) {
      if (err !== undefined) slot.swallowed++
      return
    }
    slot.fallback = why
    if (why === 'emfile') {
      // The handle table is full: release everything but the root level so the host has room for terminals and CLIs again.
      for (const [d, w] of [...slot.dirs]) if (d !== '') { w.close(); slot.dirs.delete(d) }
    }
    this.#warn(slot, why === 'emfile'
      ? `files watcher: out of file handles under ${root}; switched to refresh-on-open (${slot.dirs.size} folder watcher(s) kept)`
      : `files watcher: more than ${this.#budget} open folders under ${root}; the rest refresh on open and on window focus`, err)
    this.#emit({ root, changes: [], fallback: why })
  }

  #reconcile(root: string, slot: Slot): void {
    if (slot.closed || !slot.ig) return
    const ig = slot.ig
    const wanted = new Set<string>([''])
    for (const set of slot.owners.values()) for (const d of set) if (!isIgnored(ig, d, true)) wanted.add(d)
    for (const [d, w] of [...slot.dirs]) if (!wanted.has(d)) { w.close(); slot.dirs.delete(d) }
    // Shallowest first: the folders nearest the root are the ones most worth keeping live.
    const todo = [...wanted].filter((d) => !slot.dirs.has(d)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    let overBudget = false
    for (const d of todo) {
      if (slot.fallback === 'emfile') { overBudget = true; break }
      if (d !== '' && slot.dirs.size >= this.#budget) { overBudget = true; break }
      this.#open(root, slot, d)
    }
    if (overBudget && slot.fallback === null) this.#enterFallback(root, slot, 'budget')
    else if (!overBudget && slot.fallback === 'budget') slot.fallback = null // back under the budget
  }

  #open(root: string, slot: Slot, dir: string): void {
    // Ticket 1779: a folder reached through a symbolic link is never watched (it may lead out of the project, or back into it: a loop).
    if (dir !== '' && this.#viaLink(root, dir)) return
    let w: FSWatcher
    try {
      w = this.#watch(dir === '' ? root : join(root, dir), { persistent: false })
    } catch (err) {
      if (isFdExhaustion(err)) {
        // A burst of watchers (the host test suite, a GUI at its fd limit) can fail the root watch for a moment.
        // Without the root there are no events at all, so try again before giving the project up.
        if (dir === '' && slot.dirs.size === 0 && slot.rootTries < FILES.watchRootRetries) {
          slot.rootTries += 1
          const wait = slot.rootTries * this.#debounceMs
          setTimeout(() => { if (!slot.closed && !slot.dirs.has('')) this.#open(root, slot, '') }, wait)
          return
        }
        this.#enterFallback(root, slot, 'emfile', err)
      }
      // ENOENT (folder vanished) and EACCES (unreadable) just mean this folder is not live; it still lists fine.
      return
    }
    slot.dirs.set(dir, w)
    slot.seen.set(dir, readListing(dir === '' ? root : join(root, dir)))
    w.on('error', (err: unknown) => {
      if (isFdExhaustion(err)) { this.#enterFallback(root, slot, 'emfile', err); return }
      const message = err instanceof Error ? err.message : String(err)
      if (this.#warn(slot, `files watcher error under ${root}`, err)) this.#emit({ root, changes: [], error: message })
      if (dir !== '') { w.close(); slot.dirs.delete(dir) } // a folder that errors is dropped; the root level stays
    })
    w.on('change', (eventType: string, filename: string | Buffer | null) => {
      // macOS FSEvents coalesces under load: one callback, often with a null filename, for a whole burst of creates.
      slot.dirty.add(dir)
      const name = filename === null ? '' : String(filename)
      if (name !== '') {
        const rel = dir === '' ? name : `${dir}/${name}`
        const prev = slot.pending.get(rel)
        slot.pending.set(rel, eventType === 'rename' || prev === 'rename' ? 'rename' : 'change')
      }
      if (!slot.timer) slot.timer = setTimeout(() => { slot.timer = null; void this.#flush(root, slot) }, this.#debounceMs)
    })
  }

  #viaLink(root: string, dir: string): boolean {
    let at = root
    for (const part of dir.split('/')) {
      at = join(at, part)
      try { if (lstatSync(at).isSymbolicLink()) return true } catch { return false }
    }
    return false
  }

  async #flush(root: string, slot: Slot): Promise<void> {
    const batch = [...slot.pending]
    slot.pending.clear()
    const dirty = [...slot.dirty]
    slot.dirty.clear()
    const changes: FsChange[] = []
    const ig = slot.ig
    ig?.refresh() // a .gitignore may have changed: read the rules again
    const covered = new Set<string>()
    // Ticket 1782: an ignored entry in a watched folder is still reported (the tree shows it dimmed); a hidden one (.git) never is.
    // The folders themselves are never watched when ignored (reconcile): only their own row in the parent changes.
    const flag = (rel: string, isDir: boolean): { ignored?: true } => (ig !== null && isIgnored(ig, rel, isDir) ? { ignored: true } : {})
    const flagEither = (rel: string): { ignored?: true } => (ig !== null && (isIgnored(ig, rel, false) || isIgnored(ig, rel, true)) ? { ignored: true } : {})
    // Diff the folder itself. A null filename, or a late `change` for a file that already exists, still reports the add.
    for (const dir of dirty) {
      const abs = dir === '' ? root : join(root, dir)
      const prev = slot.seen.get(dir) ?? new Map<string, number>()
      let names: string[]
      try { names = readdirSync(abs) } catch { names = [] }
      if (names.length > FILES.watchBatchStatMax) continue
      const now = new Map<string, number>()
      for (const name of names) {
        const rel = dir === '' ? name : `${dir}/${name}`
        let st
        try { st = lstatSync(join(abs, name)) } catch { continue }
        now.set(name, st.mtimeMs)
        if (ig === null || isHidden(rel) || (!st.isFile() && !st.isDirectory())) continue
        if (!prev.has(name)) changes.push({ type: st.isDirectory() ? 'addDir' : 'add', path: rel, ...flag(rel, st.isDirectory()) })
        else if (prev.get(name) !== st.mtimeMs) changes.push({ type: 'change', path: rel, ...flag(rel, st.isDirectory()) })
        covered.add(rel)
      }
      for (const name of prev.keys()) {
        if (now.has(name)) continue
        const rel = dir === '' ? name : `${dir}/${name}`
        if (ig !== null && !isHidden(rel)) changes.push({ type: 'unlink', path: rel, ...flagEither(rel) })
        covered.add(rel)
      }
      slot.seen.set(dir, now)
    }
    const rest = batch.filter(([rel]) => !covered.has(rel))
    // A huge burst (git checkout, build output) is reported as a plain "changed" per path, without a stat each.
    const cheap = rest.length > FILES.watchBatchStatMax
    let again = false
    await Promise.all(rest.map(async ([rel, kind]) => {
      if (ig === null) return
      if (cheap) { if (!isHidden(rel)) changes.push({ type: 'change', path: rel, ...flagEither(rel) }); return }
      let st
      try { st = await lstat(join(root, rel)) } catch {
        if (ig !== null && !isHidden(rel)) {
          if (!slot.missed.has(rel)) { slot.missed.add(rel); slot.pending.set(rel, kind); again = true; return }
          slot.missed.delete(rel)
          changes.push({ type: kind === 'rename' ? 'unlink' : 'change', path: rel, ...flagEither(rel) })
        }
        return
      }
      slot.missed.delete(rel)
      if (!st.isFile() && !st.isDirectory()) return // FIFOs, sockets and devices are never reported
      if (isHidden(rel)) return
      changes.push({ type: st.isDirectory() ? (kind === 'rename' ? 'addDir' : 'change') : kind === 'rename' ? 'add' : 'change', path: rel, ...flag(rel, st.isDirectory()) })
    }))
    if (slot.closed) return
    if (again && !slot.timer) slot.timer = setTimeout(() => { slot.timer = null; void this.#flush(root, slot) }, this.#debounceMs)
    // A watched folder that was removed or renamed: its handle is useless now.
    for (const c of changes) {
      if (c.type === 'unlink' && slot.dirs.has(c.path)) { slot.dirs.get(c.path)?.close(); slot.dirs.delete(c.path) }
    }
    if (changes.length > 0) this.#emit({ root, changes })
  }
}
