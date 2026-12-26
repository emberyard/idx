import type { Dirent, Stats } from 'node:fs'
import { lstat, open, readdir, readlink, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FILES, type FileErrorKind, type FileEntry, type FilesReadParams, type FilesReadResult, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
import { isHidden, isIgnored, loadIgnore } from './ignore.js'
import { decodeText } from './text-decode.js'

/** Read of a directory, FIFO, socket or device. A user error (InvalidParams), never an internal one. */
export class NotAFileError extends Error {
  readonly fileError: FileErrorKind = 'not-a-file'
  constructor(rel: string) { super(`Not a file: ${rel}`) }
}

export class PathOutsideRootError extends Error {
  readonly fileError: FileErrorKind = 'outside-project'
  constructor(rel: string) { super(`Path escapes the project root: ${rel}`) }
}

/** Ticket 1780: a read that failed for a known reason (the kind is what the window turns into one plain sentence). */
export class FileReadError extends Error {
  constructor(readonly fileError: FileErrorKind, rel: string) { super(`Could not read ${rel}: ${fileError}`) }
}

/** The kind of a failed read, or null when it is not one the person can act on (stays an internal error). */
export function fileErrorKind(err: unknown): FileErrorKind | null {
  if (typeof err === 'object' && err !== null && 'fileError' in err) return (err as { fileError: FileErrorKind }).fileError
  const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined
  switch (code) {
    case 'ENOENT': case 'ENOTDIR': case 'ELOOP': return 'not-found'
    case 'EACCES': case 'EPERM': return 'no-permission'
    case 'EISDIR': return 'not-a-file'
    case 'EFBIG': case 'ERR_FS_FILE_TOO_LARGE': return 'too-large'
    case 'ETIMEDOUT': return 'timeout'
    default: return null
  }
}

export function resolveInside(root: string, rel: string): string {
  const r = resolve(root)
  const abs = resolve(r, rel)
  if (abs !== r && !abs.startsWith(r + sep)) throw new PathOutsideRootError(rel)
  return abs
}

export function looksBinary(buf: Uint8Array, sniff: number = FILES.binarySniffBytes): boolean {
  const n = Math.min(buf.length, sniff)
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true
  return false
}

// One collator for every compare: `localeCompare(b, undefined, opts)` builds a new one per call, which blocked the host for
// seconds when sorting the 100k+ names of a huge folder (IDX-512).
const collator = new Intl.Collator(undefined, { sensitivity: 'base' })
const byDirThenName = (a: Dirent, b: Dirent): number =>
  a.isDirectory() === b.isDirectory()
    ? collator.compare(a.name, b.name)
    : a.isDirectory() ? -1 : 1

export interface FilesServiceOptions { readMaxBytes?: number | undefined; partialBytes?: number | undefined; treeMaxEntries?: number | undefined; listTimeBudgetMs?: number | undefined }

export class FilesService {
  protected readonly readMaxBytes: number
  protected readonly partialBytes: number
  readonly #treeMax: number
  readonly #timeBudgetMs: number

  constructor(o: FilesServiceOptions = {}) {
    this.readMaxBytes = o.readMaxBytes ?? FILES.readMaxBytes
    this.partialBytes = o.partialBytes ?? FILES.partialBytes
    this.#treeMax = o.treeMaxEntries ?? FILES.treeMaxEntries
    this.#timeBudgetMs = o.listTimeBudgetMs ?? FILES.listTimeBudgetMs
  }

  async tree(p: FilesTreeParams): Promise<FilesTreeResult> {
    const ig = await loadIgnore(p.root)
    const entries: FileEntry[] = []
    let limit: 'entries' | 'time' | undefined
    const deadline = Date.now() + this.#timeBudgetMs
    const realRoot = await realpath(p.root)
    const walk = async (relDir: string, depth: number): Promise<void> => {
      const abs = resolveInside(p.root, relDir)
      let dirents
      try {
        dirents = (await readdir(abs, { withFileTypes: true })).sort(byDirThenName)
      } catch {
        return // one unreadable directory must not throw away the siblings already found
      }
      // The entries of this folder that will be listed (cap + 1 so "more existed" is known), then lstat in parallel chunks.
      const room = this.#treeMax - entries.length
      const keep: { d: Dirent; rel: string; ignored: boolean }[] = []
      for (const d of dirents) {
        if (keep.length > room) break
        const rel = relDir ? `${relDir}/${d.name}` : d.name
        if (isHidden(rel)) continue // .git and .DS_Store never show
        // Ticket 1782: an ignored entry is listed (the tree dims it). A link's kind is only known after following it: ignored if either reading is.
        const ignored = d.isSymbolicLink() ? isIgnored(ig, rel, false) || isIgnored(ig, rel, true) : isIgnored(ig, rel, d.isDirectory())
        keep.push({ d, rel, ignored })
      }
      const stats = new Map<string, Stats | null>()
      const statChunk = async (from: number): Promise<void> => {
        await Promise.all(keep.slice(from, from + FILES.statChunk).map(async ({ d, rel }) => {
          // lstat never opens the entry: safe on a FIFO with no writer (open/watch on one blocks forever).
          try { stats.set(rel, await lstat(join(abs, d.name))) } catch { stats.set(rel, null) } // vanished meanwhile
        }))
      }
      for (let i = 0; i < keep.length; i++) {
        if (i % FILES.statChunk === 0) {
          if (Date.now() > deadline) { limit = 'time'; return }
          await statChunk(i)
        }
        if (entries.length >= this.#treeMax) { limit = 'entries'; return }
        const { d, rel, ignored } = keep[i]!
        const st = stats.get(rel)
        if (!st) continue
        if (st.isSymbolicLink()) {
          // Ticket 1779: a link is listed with where it leads. It is never walked into here (no loops, no escape through the filter's deep scan);
          // opening it in the tree lists it one level at a time, and the watcher never opens it.
          entries.push({ ...(await linkEntry(join(abs, d.name), rel, d.name, realRoot)), ...(ignored ? { ignored: true } : {}) })
          continue
        }
        const kind = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
        entries.push({ path: rel, name: d.name, kind, size: kind === 'file' ? st.size : 0, mtimeMs: st.mtimeMs, ...(ignored ? { ignored: true } : {}) })
        // An ignored folder (node_modules, dist) is listed but a deep listing never walks into it.
        if (d.isDirectory() && depth > 1 && !ignored) {
          await walk(rel, depth - 1)
          if (limit) return
        }
      }
    }
    const dir = p.dir.replace(/\/+$/, '')
    // A folder reached through a link (even one that leads out of the project) lists one level at a time, read only; the walk never follows a link on its own.
    await realpath(resolveInside(p.root, dir))
    await walk(dir, p.depth)
    return { root: p.root, dir, entries, truncated: limit !== undefined, ...(limit ? { limit } : {}) }
  }

  /**
   * Reads a file of the project (read only). A link inside the project that leads outside it is read too (ticket 1779: the person's own files);
   * a path that climbs out with `..` is refused. A failure carries a kind (ticket 1780). Text is decoded by `decodeText` (UTF-8, UTF-16, Windows-1252)
   * and a file over the read cap opens in part (ticket 1781).
   */
  async read(p: FilesReadParams): Promise<FilesReadResult> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FileReadError('timeout', p.path)), FILES.readTimeoutMs) })
    try { return await Promise.race([this.#read(p), timeout]) } finally { clearTimeout(timer) }
  }

  async #read(p: FilesReadParams): Promise<FilesReadResult> {
    const abs = resolveInside(p.root, p.path)
    const real = await realpath(abs)
    const st = await stat(real)
    if (!st.isFile()) throw new NotAFileError(p.path) // FIFOs are never opened
    if (p.as === 'base64') {
      if (st.size > this.readMaxBytes) return { path: p.path, size: st.size, kind: 'too_large' }
      const buf = await readHead(real, st.size)
      return { path: p.path, size: st.size, kind: looksBinary(buf) ? 'binary' : 'text', encoding: 'base64', content: buf.toString('base64') }
    }
    const want = p.maxBytes !== undefined ? Math.min(p.maxBytes, FILES.partialMaxBytes) : st.size <= this.readMaxBytes ? st.size : Math.min(this.partialBytes, FILES.partialMaxBytes)
    const buf = await readHead(real, Math.min(want, st.size))
    const partial = buf.length < st.size
    const d = decodeText(buf, partial)
    if (d.binary) return { path: p.path, size: st.size, kind: 'binary' }
    return { path: p.path, size: st.size, kind: 'text', encoding: 'utf8', content: d.text, charset: d.charset, ...(partial ? { shownBytes: buf.length } : {}) }
  }
}

/** The first `n` bytes of a file (never the whole of a huge one). */
async function readHead(path: string, n: number): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(n)
    let got = 0
    while (got < n) {
      const { bytesRead } = await fh.read(buf, got, n - got, got)
      if (bytesRead === 0) break
      got += bytesRead
    }
    return got === n ? buf : buf.subarray(0, got)
  } finally { await fh.close() }
}

/** One listing row for a symbolic link: the kind of what it reaches, where it leads, and whether that is outside the project or missing. */
async function linkEntry(abs: string, rel: string, name: string, realRoot: string): Promise<FileEntry> {
  let target = ''
  try { target = await readlink(abs) } catch { /* listed anyway */ }
  try {
    const real = await realpath(abs)
    const st = await stat(real)
    const outside = real !== realRoot && !real.startsWith(realRoot + sep)
    const kind = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
    return { path: rel, name, kind, size: kind === 'file' ? st.size : 0, mtimeMs: st.mtimeMs, link: { target, outside, broken: false } }
  } catch {
    return { path: rel, name, kind: 'file', size: 0, link: { target, outside: false, broken: true } }
  }
}
