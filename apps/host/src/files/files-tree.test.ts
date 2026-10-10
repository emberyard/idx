import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError } from './files-service.js'

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'idx-tree-'))
  mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src', 'a.ts'), 'x')
  mkdirSync(join(root, 'node_modules')); writeFileSync(join(root, 'node_modules', 'x.js'), 'x')
  writeFileSync(join(root, '.gitignore'), 'secret.txt\n')
  writeFileSync(join(root, 'secret.txt'), 's'); writeFileSync(join(root, 'B.md'), '# b')
})

describe('FilesService.tree', () => {
  it('lists dirs first, applies default + .gitignore rules', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 1 })
    expect(r.entries.map((e) => e.path)).toEqual(['src', '.gitignore', 'B.md'])
    expect(r.entries[0]).toMatchObject({ kind: 'dir', size: 0 })
    expect(r.truncated).toBe(false)
  })
  it('recurses to depth', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 2 })
    expect(r.entries.map((e) => e.path)).toEqual(['src', 'src/a.ts', '.gitignore', 'B.md'])
  })
  it('lists a subdirectory', async () => {
    expect((await new FilesService().tree({ root, dir: 'src', depth: 1 })).entries.map((e) => e.path)).toEqual(['src/a.ts'])
  })
  it('truncates at the entry cap', async () => {
    const r = await new FilesService({ treeMaxEntries: 2 }).tree({ root, dir: '', depth: 2 })
    expect(r.entries).toHaveLength(2); expect(r.truncated).toBe(true)
  })
  it('refuses paths outside the root', async () => {
    await expect(new FilesService().tree({ root, dir: '../', depth: 1 })).rejects.toBeInstanceOf(PathOutsideRootError)
  })
})
