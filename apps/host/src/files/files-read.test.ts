import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError, looksBinary } from './files-service.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

let root: string
beforeAll(() => {
  root = mkTmp('idx-read-')
  writeFileSync(join(root, 'a.md'), '# hi')
  writeFileSync(join(root, 'img.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]))
  writeFileSync(join(root, 'big.txt'), 'x'.repeat(50))
  const outside = mkTmp('idx-out-')
  writeFileSync(join(outside, 'secret'), 's')
  symlinkSync(join(outside, 'secret'), join(root, 'link'))
})

describe('FilesService.read', () => {
  const svc = new FilesService({ readMaxBytes: 20 })
  it('reads utf8 text', async () => {
    expect(await svc.read({ root, path: 'a.md', as: 'text' })).toEqual({ path: 'a.md', size: 4, kind: 'text', encoding: 'utf8', content: '# hi', charset: 'utf8' })
  })
  it('flags binary without content in text mode', async () => {
    expect(await svc.read({ root, path: 'img.bin', as: 'text' })).toEqual({ path: 'img.bin', size: 4, kind: 'binary' })
  })
  it('returns base64 for previews', async () => {
    const r = await svc.read({ root, path: 'img.bin', as: 'base64' })
    expect(r).toMatchObject({ kind: 'binary', encoding: 'base64', content: Buffer.from([0x89, 0x50, 0x00, 0x47]).toString('base64') })
  })
  it('opens a file over the cap in part (ticket 1781)', async () => {
    const part = new FilesService({ readMaxBytes: 20, partialBytes: 10 })
    expect(await part.read({ root, path: 'big.txt', as: 'text' })).toMatchObject({ kind: 'text', size: 50, content: 'x'.repeat(10), shownBytes: 10 })
    expect(await part.read({ root, path: 'big.txt', as: 'text', maxBytes: 30 })).toMatchObject({ content: 'x'.repeat(30), shownBytes: 30 })
    expect(await part.read({ root, path: 'big.txt', as: 'text', maxBytes: 500 })).not.toHaveProperty('shownBytes')
  })
  it('still refuses a base64 read over the cap', async () => {
    expect(await svc.read({ root, path: 'big.txt', as: 'base64' })).toEqual({ path: 'big.txt', size: 50, kind: 'too_large' })
  })
  it('refuses traversal, but reads a link that leads outside, read only (ticket 1779)', async () => {
    await expect(svc.read({ root, path: '../x', as: 'text' })).rejects.toBeInstanceOf(PathOutsideRootError)
    expect(await svc.read({ root, path: 'link', as: 'text' })).toMatchObject({ kind: 'text', content: 's' })
  })
  it('looksBinary detects NUL in the sniff window', () => {
    expect(looksBinary(Buffer.from('abc'))).toBe(false)
    expect(looksBinary(Buffer.from([1, 0, 2]))).toBe(true)
  })
})
