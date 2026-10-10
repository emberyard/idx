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

export function isIgnored(ig: Ignore, rel: string, isDir: boolean): boolean {
  if (rel === '') return false
  return ig.ignores(isDir ? `${rel}/` : rel)
}
