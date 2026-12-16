import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FILE_ERRORS } from '@idx/protocol'
import { FilesService, fileErrorKind } from './files-service.js'
import { FilesWatcher } from './files-watcher.js'
import { decodeText } from './text-decode.js'

const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

const utf16le = (s: string, bom = true): Buffer => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(s, 'utf16le')])
const utf16be = (s: string, bom = true): Buffer => {
  const le = Buffer.from(s, 'utf16le'); const be = Buffer.alloc(le.length)
  for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]!; be[i + 1] = le[i]! }
  return Buffer.concat([bom ? Buffer.from([0xfe, 0xff]) : Buffer.alloc(0), be])
}

describe('symbolic links in the tree (ticket 1779)', () => {
  let root: string, outside: string
  beforeAll(() => {
    root = mkTmp('idx-links-'); outside = mkTmp('idx-links-out-')
    writeFileSync(join(root, 'real.md'), '# real'); mkdirSync(join(root, 'sub')); writeFileSync(join(root, 'sub', 'in.txt'), 'in')
    writeFileSync(join(outside, 'note.txt'), 'outside note'); mkdirSync(join(outside, 'od')); writeFileSync(join(outside, 'od', 'deep.txt'), 'd')
    symlinkSync(join(root, 'real.md'), join(root, 'inlink.md'))
    symlinkSync(join(root, 'sub'), join(root, 'sublink'))
    symlinkSync(join(outside, 'note.txt'), join(root, 'outlink.txt'))
    symlinkSync(join(outside, 'od'), join(root, 'outdir'))
    symlinkSync(join(root, 'nowhere'), join(root, 'broken'))
    symlinkSync(root, join(root, 'loop')) // a link back to the project: must never be walked into
  })

  it('lists links with where they lead, and never walks into them', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 4 })
    const by = Object.fromEntries(r.entries.map((e) => [e.path, e]))
    expect(by['inlink.md']).toMatchObject({ kind: 'file', link: { outside: false, broken: false } })
    expect(by['sublink']).toMatchObject({ kind: 'dir', link: { outside: false, broken: false } })
    expect(by['outlink.txt']).toMatchObject({ kind: 'file', link: { target: join(outside, 'note.txt'), outside: true, broken: false } })
    expect(by['outdir']).toMatchObject({ kind: 'dir', link: { outside: true } })
    expect(by['broken']).toMatchObject({ link: { broken: true } })
    expect(by['loop']).toMatchObject({ kind: 'dir' })
    expect(r.entries.some((e) => e.path.startsWith('loop/') || e.path.startsWith('outdir/') || e.path.startsWith('sublink/'))).toBe(false)
    expect(r.entries.some((e) => e.path === 'sub/in.txt')).toBe(true) // real folders still recurse
  })

  it('lists the inside of a link folder one level when it is opened, even one that leads out', async () => {
    const r = await new FilesService().tree({ root, dir: 'outdir', depth: 1 })
    expect(r.entries.map((e) => e.path)).toEqual(['outdir/deep.txt'])
    expect((await new FilesService().tree({ root, dir: 'sublink', depth: 1 })).entries.map((e) => e.path)).toEqual(['sublink/in.txt'])
  })

  it('reads a link that leads outside, read only, but never a path that climbs out', async () => {
    const svc = new FilesService()
    expect(await svc.read({ root, path: 'outlink.txt', as: 'text' })).toMatchObject({ kind: 'text', content: 'outside note' })
    expect(await svc.read({ root, path: 'inlink.md', as: 'text' })).toMatchObject({ kind: 'text', content: '# real' })
    await expect(svc.read({ root, path: '../x', as: 'text' })).rejects.toMatchObject({ fileError: 'outside-project' })
  })

  it('the watcher never opens a folder reached through a link', async () => {
    const w = new FilesWatcher(() => undefined)
    await w.set(root, true, 'o')
    w.setDirs(root, 'o', ['outdir', 'sublink', 'sub'])
    expect(w.watchedCountForTests(root)).toBe(2) // the root level and sub; neither link
    await w.closeAll()
  })
})

describe('typed read failures (ticket 1780)', () => {
  const root = mkTmp('idx-err-')
  mkdirSync(join(root, 'dir'))
  const svc = new FilesService()
  const kindOf = async (path: string): Promise<string | null> => {
    try { await svc.read({ root, path, as: 'text' }); return null } catch (e) { return fileErrorKind(e) }
  }
  it('names why', async () => {
    expect(await kindOf('missing.txt')).toBe('not-found')
    expect(await kindOf('dir')).toBe('not-a-file')
    expect(await kindOf('../x')).toBe('outside-project')
    writeFileSync(join(root, 'locked.txt'), 'x'); chmodSync(join(root, 'locked.txt'), 0o000)
    if (process.getuid?.() !== 0) expect(await kindOf('locked.txt')).toBe('no-permission')
    chmodSync(join(root, 'locked.txt'), 0o644)
  })
  it('maps codes and has one sentence per kind', () => {
    expect(fileErrorKind(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))).toBe('timeout')
    expect(fileErrorKind(Object.assign(new Error('x'), { code: 'EFBIG' }))).toBe('too-large')
    expect(fileErrorKind(new Error('plain'))).toBeNull()
    for (const k of Object.keys(FILE_ERRORS.copy)) expect(FILE_ERRORS.copy[k as keyof typeof FILE_ERRORS.copy].length).toBeGreaterThan(10)
  })
})

describe('encodings and big files (ticket 1781)', () => {
  const root = mkTmp('idx-enc-')
  const put = (n: string, b: Buffer): void => writeFileSync(join(root, n), b)
  beforeAll(() => {
    put('le.txt', utf16le('hello wörld\nline 2')); put('be.txt', utf16be('hello wörld\nline 2'))
    put('le-nobom.txt', utf16le('plain ascii text here', false)); put('be-nobom.txt', utf16be('plain ascii text here', false))
    put('latin.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x61, 0xef, 0x76, 0x65])) // "café naïve" in Latin-1
    put('bin.dat', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 0xff, 0xfe, 2]))
    put('bom8.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('ok')]))
    put('huge.log', Buffer.from('é'.repeat(600)))
  })
  const svc = new FilesService({ readMaxBytes: 100, partialBytes: 101 })
  it('decodes UTF-16 with and without a BOM, never calling it binary', async () => {
    for (const [f, cs] of [['le.txt', 'utf16le'], ['be.txt', 'utf16be']] as const) {
      expect(await svc.read({ root, path: f, as: 'text' })).toMatchObject({ kind: 'text', content: 'hello wörld\nline 2', charset: cs })
    }
    expect(await svc.read({ root, path: 'le-nobom.txt', as: 'text' })).toMatchObject({ kind: 'text', content: 'plain ascii text here', charset: 'utf16le' })
    expect(await svc.read({ root, path: 'be-nobom.txt', as: 'text' })).toMatchObject({ kind: 'text', content: 'plain ascii text here', charset: 'utf16be' })
  })
  it('falls back to Windows-1252 when the bytes are not UTF-8, and still calls real binary binary', async () => {
    expect(await svc.read({ root, path: 'latin.txt', as: 'text' })).toMatchObject({ kind: 'text', content: 'café naïve', charset: 'latin1' })
    expect(await svc.read({ root, path: 'bin.dat', as: 'text' })).toEqual({ path: 'bin.dat', size: 11, kind: 'binary' })
    expect(await svc.read({ root, path: 'bom8.txt', as: 'text' })).toMatchObject({ content: 'ok', charset: 'utf8' })
  })
  it('a part cut inside a character is not an error', async () => {
    const r = await svc.read({ root, path: 'huge.log', as: 'text' }) // 1200 bytes, first 101 cut a 2-byte character
    expect(r).toMatchObject({ kind: 'text', shownBytes: 101, size: 1200, charset: 'utf8' })
    expect(r.content).not.toContain('�')
  })
  it('decodeText cuts a UTF-16 pair cleanly', () => {
    const d = decodeText(utf16le('abcdef').subarray(0, 7), true) // BOM, a, b, and half of c
    expect(d).toMatchObject({ binary: false, text: 'ab' })
  })
})
