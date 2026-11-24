import type { Dirent, Stats } from 'node:fs'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FILES, type FileEntry, type FilesReadParams, type FilesReadResult, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

/** Read of a directory, FIFO, socket or device. A user error (InvalidParams), never an internal one. */
export class NotAFileError extends Error {
  constructor(rel: string) { super(`Not a file: ${rel}`) }
}

export class PathOutsideRootError extends Error {
  constructor(rel: string) { super(`Path escapes the project root: ${rel}`) }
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

export interface FilesServiceOptions { readMaxBytes?: number | undefined; treeMaxEntries?: number | undefined; listTimeBudgetMs?: number | undefined }

export class FilesService {
  protected readonly readMaxBytes: number
  readonly #treeMax: number
  readonly #timeBudgetMs: number

  constructor(o: FilesServiceOptions = {}) {
    this.readMaxBytes = o.readMaxBytes ?? FILES.readMaxBytes
    this.#treeMax = o.treeMaxEntries ?? FILES.treeMaxEntries
    this.#timeBudgetMs = o.listTimeBudgetMs ?? FILES.listTimeBudgetMs
  }

  async tree(p: FilesTreeParams): Promise<FilesTreeResult> {
    const ig = await loadIgnore(p.root)
    const entries: FileEntry[] = []
    let limit: 'entries' | 'time' | undefined
    const deadline = Date.now() + this.#timeBudgetMs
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
      const keep: { d: Dirent; rel: string }[] = []
      for (const d of dirents) {
        if (keep.length > room) break
        if (d.isSymbolicLink()) continue // no escape via links
        const rel = relDir ? `${relDir}/${d.name}` : d.name
        if (isIgnored(ig, rel, d.isDirectory())) continue
        keep.push({ d, rel })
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
        const { d, rel } = keep[i]!
        const st = stats.get(rel)
        if (!st) continue
        const kind = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
        entries.push({ path: rel, name: d.name, kind, size: kind === 'file' ? st.size : 0, mtimeMs: st.mtimeMs })
        if (d.isDirectory() && depth > 1) {
          await walk(rel, depth - 1)
          if (limit) return
        }
      }
    }
    const dir = p.dir.replace(/\/+$/, '')
    const realRoot = await realpath(p.root)
    const realDir = await realpath(resolveInside(p.root, dir))
    if (realDir !== realRoot && !realDir.startsWith(realRoot + sep)) throw new PathOutsideRootError(p.dir) // symlinked dir
    await walk(dir, p.depth)
    return { root: p.root, dir, entries, truncated: limit !== undefined, ...(limit ? { limit } : {}) }
  }

  /** Reads inside the project root only; symlinks are resolved and must stay inside too. */
  async read(p: FilesReadParams): Promise<FilesReadResult> {
    const abs = resolveInside(p.root, p.path)
    const realRoot = await realpath(p.root)
    const real = await realpath(abs)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new PathOutsideRootError(p.path)
    const st = await stat(real)
    if (!st.isFile()) throw new NotAFileError(p.path) // FIFOs are never opened
    if (st.size > this.readMaxBytes) return { path: p.path, size: st.size, kind: 'too_large' }
    const buf = await readFile(real)
    const binary = looksBinary(buf)
    if (p.as === 'base64') {
      return { path: p.path, size: st.size, kind: binary ? 'binary' : 'text', encoding: 'base64', content: buf.toString('base64') }
    }
    if (binary) return { path: p.path, size: st.size, kind: 'binary' }
    return { path: p.path, size: st.size, kind: 'text', encoding: 'utf8', content: buf.toString('utf8') }
  }
}
