import { FILES, type FilesGitStatusResult, type GitFileState } from '@idx/protocol'
import { makeGitRunner, type RunGit } from '../projects/project-cards.js'

/**
 * Ticket 1783: the project's git state for the Files tree. Read only: `git --no-optional-locks status --porcelain=v2 -z` (the runner puts the global flag first) through the host's
 * guarded runner (no repo program ever starts, nothing is written to git). A failure, a timeout, a missing git or a folder that is not a
 * repository is `known: false`: the tree then shows nothing, never a guess.
 */

/** One state from git's two-letter XY (index, work tree) and the record kind. The worst reading wins when both columns say something. */
function stateOf(kind: string, xy: string): GitFileState {
  if (kind === 'u') return 'conflict'
  if (kind === '?') return 'untracked'
  const x = xy[0] ?? '.'
  const y = xy[1] ?? '.'
  if (x === 'D' || y === 'D') return 'deleted'
  if (kind === '2' || x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'renamed'
  if (x === 'A' || y === 'A') return 'added'
  return 'modified'
}

/** Reads `status --porcelain=v2 -z`. `prefix` is where the project sits inside the repository ('' = at its top, else `sub/dir/`): paths outside it are dropped. */
export function parseStatus(raw: string, prefix: string, max: number = FILES.git.maxEntries): { files: Record<string, GitFileState>; truncated: boolean } {
  const files: Record<string, GitFileState> = {}
  let count = 0
  const recs = raw.split('\0')
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!
    const kind = rec[0]
    if (kind === undefined || kind === '#' || kind === '!') continue
    const parts = rec.split(' ')
    let path: string
    if (kind === '?') path = rec.slice(2)
    else if (kind === '1') path = parts.slice(8).join(' ')
    else if (kind === '2') { path = parts.slice(9).join(' '); i++ } // the next record is the old name
    else if (kind === 'u') path = parts.slice(10).join(' ')
    else continue
    if (!path.startsWith(prefix)) continue
    const rel = path.slice(prefix.length)
    if (rel === '') continue
    if (count >= max) return { files, truncated: true }
    files[rel] = stateOf(kind, parts[1] ?? '')
    count++
  }
  return { files, truncated: false }
}

interface Entry { gen: number; at: number; result?: FilesGitStatusResult; running?: Promise<FilesGitStatusResult> }

export class GitStatusService {
  readonly #run: RunGit
  readonly #now: () => number
  readonly #cacheMs: number
  readonly #entries = new Map<string, Entry>()

  constructor(o: { run?: RunGit | undefined; now?: (() => number) | undefined; cacheMs?: number | undefined } = {}) {
    this.#run = o.run ?? makeGitRunner({ timeoutMs: FILES.git.timeoutMs, concurrency: FILES.git.concurrency })
    this.#now = o.now ?? Date.now
    this.#cacheMs = o.cacheMs ?? FILES.git.cacheMs
  }

  /** The cached answer while it is fresh and nothing changed; one run at a time per project, shared by everyone asking. */
  async get(root: string): Promise<FilesGitStatusResult> {
    const e = this.#entries.get(root) ?? { gen: 0, at: 0 }
    this.#entries.set(root, e)
    if (e.result && this.#now() - e.at < this.#cacheMs) return e.result
    if (e.running) return e.running
    const gen = e.gen
    const running = this.#read(root).then((result) => {
      if (e.gen === gen) { e.result = result; e.at = this.#now() }
      return result
    }).finally(() => { if (e.running === running) delete e.running })
    e.running = running
    return running
  }

  /** The working tree changed: the next ask reads git again. A run already under way is not trusted for it. */
  invalidate(root: string): void {
    const e = this.#entries.get(root)
    if (!e) return
    e.gen++
    delete e.result
    delete e.running
  }

  async #read(root: string): Promise<FilesGitStatusResult> {
    const unknown: FilesGitStatusResult = { known: false, files: {} }
    const prefix = await this.#run(root, ['rev-parse', '--show-prefix'])
    if (prefix === null) return unknown
    const raw = await this.#run(root, ['status', '--porcelain=v2', '-z', '--untracked-files=all'])
    if (raw === null) return unknown
    const { files, truncated } = parseStatus(raw, prefix.trim())
    return { known: true, files, ...(truncated ? { truncated: true } : {}) }
  }
}
