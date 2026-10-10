import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FILES, type FileEntry, type FilesTreeParams, type FilesTreeResult } from '@idx/protocol'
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
    resolveInside(p.root, dir)
    await walk(dir, p.depth)
    return { root: p.root, dir, entries, truncated }
  }
}
