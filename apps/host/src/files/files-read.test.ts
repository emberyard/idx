import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError, looksBinary } from './files-service.js'

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'idx-read-'))
  writeFileSync(join(root, 'a.md'), '# hi')
  writeFileSync(join(root, 'img.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]))
  writeFileSync(join(root, 'big.txt'), 'x'.repeat(50))
  const outside = mkdtempSync(join(tmpdir(), 'idx-out-'))
  writeFileSync(join(outside, 'secret'), 's')
  symlinkSync(join(outside, 'secret'), join(root, 'link'))
})

describe('FilesService.read', () => {
  const svc = new FilesService({ readMaxBytes: 20 })
  it('reads utf8 text', async () => {
    expect(await svc.read({ root, path: 'a.md', as: 'text' })).toEqual({ path: 'a.md', size: 4, kind: 'text', encoding: 'utf8', content: '# hi' })
  })
  it('flags binary without content in text mode', async () => {
    expect(await svc.read({ root, path: 'img.bin', as: 'text' })).toEqual({ path: 'img.bin', size: 4, kind: 'binary' })
  })
  it('returns base64 for previews', async () => {
    const r = await svc.read({ root, path: 'img.bin', as: 'base64' })
    expect(r).toMatchObject({ kind: 'binary', encoding: 'base64', content: Buffer.from([0x89, 0x50, 0x00, 0x47]).toString('base64') })
  })
  it('refuses over the cap', async () => {
    expect(await svc.read({ root, path: 'big.txt', as: 'text' })).toEqual({ path: 'big.txt', size: 50, kind: 'too_large' })
  })
  it('refuses traversal and symlink escape', async () => {
    await expect(svc.read({ root, path: '../x', as: 'text' })).rejects.toBeInstanceOf(PathOutsideRootError)
    await expect(svc.read({ root, path: 'link', as: 'text' })).rejects.toBeInstanceOf(PathOutsideRootError)
  })
  it('looksBinary detects NUL in the sniff window', () => {
    expect(looksBinary(Buffer.from('abc'))).toBe(false)
    expect(looksBinary(Buffer.from([1, 0, 2]))).toBe(true)
  })
})
