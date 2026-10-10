import { realpath } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import { invalid } from '../errors.js'

const real = (p: string): Promise<string | null> => realpath(p).catch(() => null)
const within = (root: string, p: string): boolean => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep)

/**
 * Path jail for files.*: a root must be a registered project's folder, and any path must resolve (symlinks
 * followed) inside one. Windows can only see what the user opened as a project.
 */
export class ProjectRootGuard {
  readonly #paths: () => readonly string[]

  constructor(projectPaths: () => readonly string[]) { this.#paths = projectPaths }

  /** The registered project path that `root` names, lexically or through symlinks. */
  async root(root: string): Promise<string> {
    if (!isAbsolute(root)) throw invalid(`Root must be an absolute project path: ${root}`)
    const want = resolve(root)
    const wantReal = await real(want)
    for (const p of this.#paths()) {
      if (resolve(p) === want) return p
      if (wantReal !== null && (await real(p)) === wantReal) return p
    }
    throw invalid(`Not a project root: ${root}`)
  }

  /** `abs` itself when its real path lies inside a registered project's real path. */
  async inside(abs: string): Promise<string> {
    if (!isAbsolute(abs)) throw invalid(`Path must be absolute: ${abs}`)
    const target = await real(resolve(abs))
    if (target === null) throw invalid(`No such file: ${abs}`)
    for (const p of this.#paths()) {
      const r = await real(p)
      if (r !== null && within(r, target)) return abs
    }
    throw invalid(`Path is outside every project: ${abs}`)
  }
}
