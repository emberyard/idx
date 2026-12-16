import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GitStatusService, parseStatus } from './git-status.js'

const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' })
}
const write = (root: string, rel: string, text = 'x'): void => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text) }

describe('parseStatus', () => {
  it('reads every record kind of porcelain v2 -z, including a rename with its old name and a name with spaces', () => {
    const raw = [
      '1 .M N... 100644 100644 100644 aaa bbb src/a.ts',
      '1 A. N... 000000 100644 100644 000 bbb new file.ts',
      '1 .D N... 100644 100644 000000 aaa bbb gone.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 moved.ts', 'was.ts',
      'u UU N... 100644 100644 100644 100644 a b c clash.ts',
      '? loose.txt', '! ignored.log', '# branch.head main',
    ].join('\0') + '\0'
    expect(parseStatus(raw, '').files).toEqual({
      'src/a.ts': 'modified', 'new file.ts': 'added', 'gone.ts': 'deleted', 'moved.ts': 'renamed', 'clash.ts': 'conflict', 'loose.txt': 'untracked',
    })
  })
  it('keeps only paths under the project folder when it sits inside a bigger repository, and caps the count', () => {
    const raw = ['? app/a.txt', '? other/b.txt', '? app/sub/c.txt'].join('\0') + '\0'
    expect(parseStatus(raw, 'app/').files).toEqual({ 'a.txt': 'untracked', 'sub/c.txt': 'untracked' })
    expect(parseStatus(raw, '', 2)).toMatchObject({ truncated: true })
  })
})

describe('GitStatusService on real temp repositories', { timeout: 60_000 }, () => {
  it('reports modified, added, untracked, deleted, renamed and a conflict, and nothing for a clean tree or ignored files', async () => {
    const root = mkTmp('idx-gitstatus-')
    git(root, 'init', '-q', '-b', 'main')
    write(root, '.gitignore', 'ignored.log\n'); write(root, 'keep.txt', 'one'); write(root, 'edit.txt', 'one'); write(root, 'old-name.txt', 'rename me please'); write(root, 'gone.txt'); write(root, 'src/deep.ts', 'a')
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first')
    const svc = new GitStatusService({ cacheMs: 0 })
    expect(await svc.get(root)).toEqual({ known: true, files: {} })

    write(root, 'edit.txt', 'two'); write(root, 'ignored.log'); write(root, 'fresh/untracked.txt'); write(root, 'staged.txt'); git(root, 'add', 'staged.txt')
    rmSync(join(root, 'gone.txt')); renameSync(join(root, 'old-name.txt'), join(root, 'new-name.txt')); git(root, 'add', '-A', 'new-name.txt', 'old-name.txt')
    const r = await svc.get(root)
    expect(r.known).toBe(true)
    expect(r.files).toEqual({
      'edit.txt': 'modified', 'fresh/untracked.txt': 'untracked', 'staged.txt': 'added', 'gone.txt': 'deleted', 'new-name.txt': 'renamed',
    })
  })
  it('reports a merge conflict', async () => {
    const root = mkTmp('idx-gitstatus-merge-')
    git(root, 'init', '-q', '-b', 'main'); write(root, 'f.txt', 'base'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
    git(root, 'checkout', '-q', '-b', 'side'); write(root, 'f.txt', 'side'); git(root, 'commit', '-q', '-am', 'side')
    git(root, 'checkout', '-q', 'main'); write(root, 'f.txt', 'main'); git(root, 'commit', '-q', '-am', 'main')
    try { git(root, 'merge', 'side') } catch { /* the conflict is the point */ }
    expect((await new GitStatusService({ cacheMs: 0 }).get(root)).files['f.txt']).toBe('conflict')
  })
  it('a project folder inside a bigger repository sees only its own files, relative to itself', async () => {
    const top = mkTmp('idx-gitstatus-mono-')
    git(top, 'init', '-q', '-b', 'main'); write(top, 'app/a.txt', 'a'); write(top, 'other/b.txt', 'b'); git(top, 'add', '-A'); git(top, 'commit', '-q', '-m', 'x')
    write(top, 'app/a.txt', 'changed'); write(top, 'other/b.txt', 'changed')
    expect((await new GitStatusService({ cacheMs: 0 }).get(join(top, 'app'))).files).toEqual({ 'a.txt': 'modified' })
  })
  it('a folder that is not a repository is unknown (nothing shown), never an error', async () => {
    const root = mkTmp('idx-gitstatus-none-'); write(root, 'a.txt')
    expect(await new GitStatusService({ cacheMs: 0 }).get(root)).toEqual({ known: false, files: {} })
  })
  it('git failing or timing out is unknown, and a fresh answer is reused until a change invalidates it', async () => {
    let calls = 0
    const svc = new GitStatusService({ cacheMs: 60_000, run: async (_c, args) => { calls++; return args[0] === 'rev-parse' ? '' : '? a.txt\0' } })
    await svc.get('/p'); await svc.get('/p')
    expect(calls).toBe(2) // one rev-parse + one status, the second ask came from the cache
    svc.invalidate('/p'); await svc.get('/p')
    expect(calls).toBe(4)
    expect(await new GitStatusService({ run: async () => null }).get('/p')).toEqual({ known: false, files: {} })
  })
})
