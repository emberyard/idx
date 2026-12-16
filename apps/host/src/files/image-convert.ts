import { execFile } from 'node:child_process'
import { mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { extname, join } from 'node:path'
import { FILES, type FilesConvertImageResult } from '@idx/protocol'
import { resolveInside } from './files-service.js'

/** Runs one program with argv (never a shell); rejects with the error (`code` ENOENT = the program is missing, `killed` = timed out). */
export type RunFn = (file: string, args: string[], timeoutMs: number) => Promise<void>
export const runFile: RunFn = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => { execFile(file, args, { timeout: timeoutMs }, (err) => (err ? reject(err) : resolve())) })

export interface ConvertDeps { dataDir: string; run?: RunFn | undefined; platform?: NodeJS.Platform | undefined }

/**
 * Ticket 1788: a HEIC / HEIF / TIFF / JPEG 2000 picture as a PNG for the preview, made by the Mac's own `sips` (`sips -s format png -Z <px>`).
 * The PNG is written to a scratch file in the app's own data folder, never the project, read, and deleted again whatever happens. The source is
 * only read. Any failure is one plain reason, never a thrown error.
 */
export async function convertImage(p: { root: string; path: string }, d: ConvertDeps): Promise<FilesConvertImageResult> {
  const ext = extname(p.path).slice(1).toLowerCase()
  if (!(FILES.convert.extensions as readonly string[]).includes(ext)) return { ok: false, reason: 'unsupported' }
  if ((d.platform ?? process.platform) !== 'darwin') return { ok: false, reason: 'unavailable' }
  let src: string
  try {
    src = await realpath(resolveInside(p.root, p.path))
    const st = await stat(src)
    if (!st.isFile()) return { ok: false, reason: 'not-found' }
    if (st.size > FILES.convert.maxInputBytes) return { ok: false, reason: 'too-large' }
  } catch { return { ok: false, reason: 'not-found' } }
  const dir = join(d.dataDir, FILES.convert.dirName)
  const out = join(dir, `${randomUUID()}.png`)
  try {
    await mkdir(dir, { recursive: true })
    await (d.run ?? runFile)('/usr/bin/sips', ['-s', 'format', 'png', '-Z', String(FILES.convert.maxPx), src, '--out', out], FILES.convert.timeoutMs)
    const png = await readFile(out)
    if (png.length === 0) return { ok: false, reason: 'failed' }
    return { ok: true, dataUrl: `data:image/png;base64,${png.toString('base64')}` }
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { killed?: boolean }
    // `spawn /usr/bin/sips ENOENT`: the program is not there. (A missing scratch file after a "successful" run is a failed conversion.)
    if (e.code === 'ENOENT' && String(e.syscall ?? '').startsWith('spawn')) return { ok: false, reason: 'unavailable' }
    return { ok: false, reason: e.killed === true ? 'timeout' : 'failed' }
  } finally {
    await rm(out, { force: true }).catch(() => undefined)
  }
}
