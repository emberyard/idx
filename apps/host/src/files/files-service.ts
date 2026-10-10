import type { Dirent } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FILES, type FileEntry, type FilesReadParams, type FilesReadResult, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
import { isIgnored, loadIgnore } from './ignore.js'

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

const byDirThenName = (a: Dirent, b: Dirent): number =>
  a.isDirectory() === b.isDirectory()
    ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    : a.isDirectory() ? -1 : 1

export interface FilesServiceOptions { readMaxBytes?: number | undefined; treeMaxEntries?: number | undefined }

export class FilesService {
  protected readonly readMaxBytes: number
  readonly #treeMax: number

  constructor(o: FilesServiceOptions = {}) {
    this.readMaxBytes = o.readMaxBytes ?? FILES.readMaxBytes
    this.#treeMax = o.treeMaxEntries ?? FILES.treeMaxEntries
  }

  async tree(p: FilesTreeParams): Promise<FilesTreeResult> {
    const ig = await loadIgnore(p.root)
    const entries: FileEntry[] = []
    let truncated = false
    const walk = async (relDir: string, depth: number): Promise<void> => {
      const abs = resolveInside(p.root, relDir)
      const dirents = (await readdir(abs, { withFileTypes: true })).sort(byDirThenName)
      for (const d of dirents) {
        if (entries.length >= this.#treeMax) { truncated = true; return }
        const isDir = d.isDirectory()
        if (!isDir && !d.isFile()) continue // symlinks/sockets skipped: no escape via links
        const rel = relDir ? `${relDir}/${d.name}` : d.name
        if (isIgnored(ig, rel, isDir)) continue
        const st = await stat(join(abs, d.name))
        entries.push({ path: rel, name: d.name, kind: isDir ? 'dir' : 'file', size: isDir ? 0 : st.size, mtimeMs: st.mtimeMs })
        if (isDir && depth > 1) await walk(rel, depth - 1)
      }
    }
    const dir = p.dir.replace(/\/+$/, '')
    const realRoot = await realpath(p.root)
    const realDir = await realpath(resolveInside(p.root, dir))
    if (realDir !== realRoot && !realDir.startsWith(realRoot + sep)) throw new PathOutsideRootError(p.dir) // symlinked dir
    await walk(dir, p.depth)
    return { root: p.root, dir, entries, truncated }
  }

  /** Reads inside the project root only; symlinks are resolved and must stay inside too. */
  async read(p: FilesReadParams): Promise<FilesReadResult> {
    const abs = resolveInside(p.root, p.path)
    const realRoot = await realpath(p.root)
    const real = await realpath(abs)
    if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new PathOutsideRootError(p.path)
    const st = await stat(real)
    if (!st.isFile()) throw new Error(`Not a file: ${p.path}`)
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
