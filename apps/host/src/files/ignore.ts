import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { FILES } from '@idx/protocol'

/** Default ignores + the project's root .gitignore (nested .gitignore files are out of scope for v1). */
export async function loadIgnore(root: string): Promise<Ignore> {
  const ig = ignore().add([...FILES.defaultIgnores])
  try { ig.add(await readFile(join(root, '.gitignore'), 'utf8')) } catch { /* no .gitignore */ }
  return ig
}

/**
 * `ignore` throws a RangeError for anything that is not a clean relative path ('..', '../x', absolute). Such a path is
 * outside the root by definition (chokidar can report the parent of a missing root), so it is "ignored", never thrown.
 */
export function isIgnored(ig: Ignore, rel: string, isDir: boolean): boolean {
  if (rel === '') return false
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('/')) return true
  try {
    return ig.ignores(isDir ? `${rel}/` : rel)
  } catch {
    return true
  }
}
