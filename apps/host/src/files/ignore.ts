import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { FILES } from '@idx/protocol'

/** A .gitignore bigger than this is not read (a generated file, not a rule list). */
const RULES_MAX_BYTES = 256 * 1024

/**
 * The project's ignore rules the way git reads them (ticket 1782): the default heavy folders and the root `.gitignore`, plus every
 * nested `.gitignore` (its rules apply below its own folder; a deeper file wins over a shallower one, and a folder that is ignored
 * hides everything inside it). Nested files are read the first time a path under them is asked about and kept until `refresh()`.
 * Reads only, never writes. `ignores` takes a project-relative path; a trailing slash says it is a folder (the `ignore` package's shape).
 */
export class GitIgnore {
  readonly #root: string
  readonly #rules = new Map<string, Ignore | null>()

  constructor(root: string) { this.#root = root }

  /** Forget what was read; the next lookup reads the files again (a .gitignore changed). */
  refresh(): void { this.#rules.clear() }

  #load(dir: string): Ignore | null {
    if (this.#rules.has(dir)) return this.#rules.get(dir) ?? null
    let text: string | null = null
    try {
      const buf = readFileSync(join(this.#root, dir, '.gitignore'))
      if (buf.length <= RULES_MAX_BYTES) text = buf.toString('utf8')
    } catch { /* no .gitignore here */ }
    let ig: Ignore | null = null
    if (dir === '') { ig = ignore().add([...FILES.defaultIgnores]); if (text !== null) ig.add(text) } else if (text !== null) ig = ignore().add(text)
    this.#rules.set(dir, ig)
    return ig
  }

  /** One path on its own: the deepest .gitignore that has a say decides; the root level also carries the default folders. */
  #own(rel: string, isDir: boolean): boolean {
    const parts = rel.split('/')
    for (let d = parts.length - 1; d >= 0; d--) {
      const ig = this.#load(parts.slice(0, d).join('/'))
      if (!ig) continue
      const r = ig.test(parts.slice(d).join('/') + (isDir ? '/' : ''))
      if (r.ignored) return true
      if (r.unignored) return false
    }
    return false
  }

  ignores(path: string): boolean {
    const isDir = path.endsWith('/')
    const parts = (isDir ? path.slice(0, -1) : path).split('/')
    for (let i = 1; i <= parts.length; i++) {
      if (this.#own(parts.slice(0, i).join('/'), i < parts.length || isDir)) return true
    }
    return false
  }
}

/** Reads the project's ignore rules (root file now, nested files as paths ask for them). */
export async function loadIgnore(root: string): Promise<GitIgnore> {
  return new GitIgnore(root)
}

/** `.git` and `.DS_Store` never show at all (not even dimmed): they are not the person's files. */
export function isHidden(rel: string): boolean {
  return rel.split('/').some((p) => (FILES.hidden as readonly string[]).includes(p))
}

/**
 * `ignore` throws a RangeError for anything that is not a clean relative path ('..', '../x', absolute). Such a path is
 * outside the root by definition (chokidar can report the parent of a missing root), so it is "ignored", never thrown.
 */
export function isIgnored(ig: GitIgnore, rel: string, isDir: boolean): boolean {
  if (rel === '') return false
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('/')) return true
  try {
    return ig.ignores(isDir ? `${rel}/` : rel)
  } catch {
    return true
  }
}
