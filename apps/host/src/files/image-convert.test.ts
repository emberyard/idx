import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { convertImage, type RunFn } from './image-convert.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
let proj = ''
let data = ''
beforeEach(async () => {
  proj = await mkdtemp(join(tmpdir(), 'idx-conv-p-'))
  data = await mkdtemp(join(tmpdir(), 'idx-conv-d-'))
  await writeFile(join(proj, 'a.heic'), 'not really heic')
})
afterEach(async () => { await rm(proj, { recursive: true, force: true }); await rm(data, { recursive: true, force: true }) })

/** A fake sips: writes the PNG where `--out` says, like the real one. */
const fakeSips: RunFn = async (_f, args) => { await writeFile(args[args.indexOf('--out') + 1]!, PNG) }

describe('HEIC and the like as a PNG (ticket 1788)', () => {
  it('returns a PNG data URL and leaves no scratch file, in the data folder and not the project', async () => {
    const r = await convertImage({ root: proj, path: 'a.heic' }, { dataDir: data, run: fakeSips, platform: 'darwin' })
    expect(r).toEqual({ ok: true, dataUrl: `data:image/png;base64,${PNG.toString('base64')}` })
    expect(await readdir(join(data, 'preview-convert'))).toEqual([])
    expect(await readdir(proj)).toEqual(['a.heic'])
  })
  it('asks sips for a bounded PNG and never lets the file name become an option', async () => {
    let seen: string[] = []
    await mkdir(join(proj, 'sub'))
    await writeFile(join(proj, 'sub', '-evil.HEIF'), 'x')
    await convertImage({ root: proj, path: 'sub/-evil.HEIF' }, { dataDir: data, run: async (_f, a) => { seen = a; await writeFile(a[a.indexOf('--out') + 1]!, PNG) }, platform: 'darwin' })
    expect(seen.slice(0, 5)).toEqual(['-s', 'format', 'png', '-Z', '2560'])
    expect(seen[5]!.startsWith('/')).toBe(true)
  })
  it('says why in one reason: wrong kind, outside the project, missing, no sips, slow, failing', async () => {
    const d = { dataDir: data, platform: 'darwin' as const }
    expect(await convertImage({ root: proj, path: 'a.png' }, { ...d, run: fakeSips })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await convertImage({ root: proj, path: '../x.heic' }, { ...d, run: fakeSips })).toEqual({ ok: false, reason: 'not-found' })
    expect(await convertImage({ root: proj, path: 'gone.heic' }, { ...d, run: fakeSips })).toEqual({ ok: false, reason: 'not-found' })
    expect(await convertImage({ root: proj, path: 'a.heic' }, { dataDir: data, platform: 'linux', run: fakeSips })).toEqual({ ok: false, reason: 'unavailable' })
    const missing: RunFn = async () => { throw Object.assign(new Error('spawn /usr/bin/sips ENOENT'), { code: 'ENOENT', syscall: 'spawn /usr/bin/sips' }) }
    expect(await convertImage({ root: proj, path: 'a.heic' }, { ...d, run: missing })).toEqual({ ok: false, reason: 'unavailable' })
    const slow: RunFn = async () => { throw Object.assign(new Error('timed out'), { killed: true }) }
    expect(await convertImage({ root: proj, path: 'a.heic' }, { ...d, run: slow })).toEqual({ ok: false, reason: 'timeout' })
    const bad: RunFn = async () => { throw new Error('Error: not a valid file') }
    expect(await convertImage({ root: proj, path: 'a.heic' }, { ...d, run: bad })).toEqual({ ok: false, reason: 'failed' })
    expect(await readdir(join(data, 'preview-convert'))).toEqual([])
  })
  it.runIf(process.platform === 'darwin')('turns a real HEIC made by the Mac itself into a real PNG', async () => {
    const src = join(proj, 'seed.png')
    await writeFile(src, PNG)
    await new Promise<void>((res, rej) => { execFile('/usr/bin/sips', ['-s', 'format', 'heic', src, '--out', join(proj, 'real.heic')], (e) => (e ? rej(e) : res())) })
    const r = await convertImage({ root: proj, path: 'real.heic' }, { dataDir: data })
    expect(r.ok).toBe(true)
    if (r.ok) expect(Buffer.from(r.dataUrl.split(',')[1]!, 'base64').subarray(1, 4).toString()).toBe('PNG')
  })
})
