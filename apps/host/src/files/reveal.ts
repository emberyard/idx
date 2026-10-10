import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { FILES, type FilesRevealParams } from '@idx/protocol'

export type ExecFn = (file: string, args: string[]) => Promise<void>

export const execFileAsync: ExecFn = (file, args) =>
  new Promise((resolve, reject) => { execFile(file, args, (err) => (err ? reject(err) : resolve())) })

/** "Open in Finder / Cursor" (spec §9). execFile with argv, never a shell string. */
export async function revealPath(p: FilesRevealParams, exec: ExecFn = execFileAsync): Promise<void> {
  if (!isAbsolute(p.path)) throw new Error(`Path must be absolute: ${p.path}`)
  if (p.app === 'finder') await exec('open', ['-R', p.path])
  else await exec('open', ['-a', FILES.editorAppName, p.path])
}
