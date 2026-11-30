import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FilesService, PathOutsideRootError } from './files-service.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

let root: string
beforeAll(() => {
  root = mkTmp('idx-tree-')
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

describe('FilesService.tree on a huge folder (IDX-512)', () => {
  it('stops at the time box with limit "time" and what it has, instead of running on', async () => {
    const big = mkTmp('idx-tree-big-')
    for (let i = 0; i < 400; i++) writeFileSync(join(big, `f${i}.txt`), 'x')
    const r = await new FilesService({ listTimeBudgetMs: -1 }).tree({ root: big, dir: '', depth: 1 })
    expect(r.truncated).toBe(true); expect(r.limit).toBe('time'); expect(r.entries.length).toBeLessThan(400)
  })
  it('says limit "entries" at the cap, lists dirs first and keeps a stable order across chunks', async () => {
    const big = mkTmp('idx-tree-big2-')
    for (let i = 0; i < 300; i++) writeFileSync(join(big, `f${String(i).padStart(3, '0')}.txt`), 'x')
    mkdirSync(join(big, 'zdir'))
    const r = await new FilesService({ treeMaxEntries: 150 }).tree({ root: big, dir: '', depth: 1 })
    expect(r.limit).toBe('entries'); expect(r.entries).toHaveLength(150)
    expect(r.entries[0]).toMatchObject({ path: 'zdir', kind: 'dir' })
    expect(r.entries[1]?.path).toBe('f000.txt'); expect(r.entries[149]?.path).toBe('f148.txt')
  })
  it('does not set limit when everything fits', async () => {
    const r = await new FilesService().tree({ root, dir: '', depth: 1 })
    expect(r.limit).toBeUndefined()
  })
  it('an unreadable directory does not hide a sibling file', async () => {
    const dir = mkTmp('idx-tree-lock-')
    const locked = join(dir, 'locked')
    mkdirSync(locked)
    writeFileSync(join(dir, 'ok.txt'), 'ok')
    chmodSync(locked, 0o000)
    try {
      const r = await new FilesService().tree({ root: dir, dir: '', depth: 2 })
      expect(r.entries.map((e) => e.path)).toContain('ok.txt')
      expect(r.entries.map((e) => e.path)).toContain('locked')
    } finally { chmodSync(locked, 0o755) }
  })
})
