// IDX-1417 (security audit IDX-1411 finding 1): an automatic "Accept edits" answer covers only edits inside the chat folder
// that are not sensitive. Real folders and links in a temp dir, so the realpath rule is tested, not just the spelling.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { editPathsOf, editsAutoAllowed, sensitiveEditPath } from '../src/safe-path.js';

const base = mkdtempSync(join(tmpdir(), 'idx-1417-'));
const cwd = join(base, 'proj');
const outside = join(base, 'outside');
mkdirSync(join(cwd, 'src'), { recursive: true });
mkdirSync(outside);
writeFileSync(join(cwd, 'src', 'a.ts'), 'x');
symlinkSync(outside, join(cwd, 'out-link'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('editsAutoAllowed', () => {
  it('allows ordinary files inside the chat folder, existing or new, absolute or relative', () => {
    expect(editsAutoAllowed(cwd, [join(cwd, 'src', 'a.ts')])).toBe(true);
    expect(editsAutoAllowed(cwd, [join(cwd, 'src', 'new', 'b.ts')])).toBe(true);
    expect(editsAutoAllowed(cwd, ['src/a.ts', './README.md'])).toBe(true);
  });

  it('asks (false) for the audit\'s cases: Git hooks, Claude settings and hooks, shell start-up files, IDX app data, outside the project', () => {
    for (const p of [
      join(cwd, '.git', 'hooks', 'pre-commit'), join(cwd, '.GIT', 'config'), join(cwd, '.husky', 'pre-commit'),
      join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'hooks', 'x.sh'), join(cwd, '.claude', 'agents', 'a.md'),
      join(cwd, '.gemini', 'settings.json'), join(cwd, '.cursor', 'mcp.json'), join(cwd, 'CLAUDE.md'), join(cwd, 'AGENTS.md'),
      join(cwd, '.zshrc'), join(cwd, '.env'), join(cwd, '.env.local'), join(cwd, '.github', 'workflows', 'ci.yml'), join(cwd, '.vscode', 'tasks.json'),
      join(homedir(), '.zshrc'), join(homedir(), 'Library', 'Application Support', 'IDX', 'host.json'),
      join(outside, 'x.ts'), join(cwd, '..', 'outside', 'x.ts'), '../outside/x.ts', join(cwd, 'out-link', 'x.ts'),
    ]) expect(editsAutoAllowed(cwd, [p]), p).toBe(false);
  });

  it('asks when no path is known, when any one of several paths is outside, and for a bad folder', () => {
    expect(editsAutoAllowed(cwd, [])).toBe(false);
    expect(editsAutoAllowed(cwd, [join(cwd, 'src', 'a.ts'), join(homedir(), '.zshrc')])).toBe(false);
    expect(editsAutoAllowed('', [join(cwd, 'src', 'a.ts')])).toBe(false);
    expect(editsAutoAllowed('relative/dir', ['a.ts'])).toBe(false);
    expect(editsAutoAllowed(cwd, [`${cwd}/src/a\0.ts`])).toBe(false);
  });

  it('judges the path below the chat folder: a project that itself lives in a dot-folder still gets automatic edits', () => {
    const dotted = join(base, '.work', 'proj2');
    mkdirSync(dotted, { recursive: true });
    expect(editsAutoAllowed(dotted, [join(dotted, 'a.ts')])).toBe(true);
    expect(sensitiveEditPath('src/a.ts')).toBe(false);
    expect(sensitiveEditPath('.git/hooks/x')).toBe(true);
  });
});

describe('editsAutoAllowed: review of IDX-1417', () => {
  it('folds like the Mac disk (NFKC): `ſ` is `s`, so `.vscode/taſks.json` and friends still ask', () => {
    for (const r of ['.vscode/taſks.json', '.huſky/pre-commit', '.github/workflowſ/ci.yml', 'AGENTſ.md', '.agentſ/x', '.vscode/ſettings.json'])
      expect(editsAutoAllowed(cwd, [join(cwd, r)]), r).toBe(false);
  });
  it('a path starting with ~ is never automatic (some CLIs expand it)', () => {
    for (const r of ['~/.local/bin/git', '~/other-repo/x', '~', '~/proj/src/a.ts']) expect(editsAutoAllowed(cwd, [r]), r).toBe(false);
  });
  it('agent config, code-running tool config and home-level folders ask', () => {
    for (const r of ['opencode.json', 'opencode.jsonc', '.mcp.json', '.vscode/mcp.json', 'CLAUDE.local.md', '.cursorrules', '.github/copilot-instructions.md',
      '.envrc', '.yarnrc.yml', '.pre-commit-config.yaml', 'lefthook.yml', '.local/bin/git', '.config/git/config', 'Library/Containers/x'])
      expect(editsAutoAllowed(cwd, [join(cwd, r)]), r).toBe(false);
  });
});

describe('editPathsOf', () => {
  it('collects diff paths, locations and a move\'s raw-input target, without duplicates', () => {
    expect(editPathsOf(
      { content: [{ type: 'diff', path: '/p/a.ts' }, { type: 'content' }], locations: [{ path: '/p/a.ts' }, { path: '/p/b.ts' }] },
      { rawInput: { path: '/p/c.ts', destination: '/elsewhere/d.ts', paths: ['/p/e.ts'] } },
      undefined,
    )).toEqual(['/p/a.ts', '/p/b.ts', '/p/c.ts', '/elsewhere/d.ts', '/p/e.ts']);
    expect(editPathsOf({ title: 'Edit' } as never)).toEqual([]);
    expect(editPathsOf({ rawInput: { files: [{ path: '/etc/x' }, { file_path: '/p/y' }] } })).toEqual(['/etc/x', '/p/y']);
    expect(editPathsOf({ rawInput: { patchText: '*** Begin Patch\n*** Update File: /p/a.ts\n*** Move to: /etc/b.ts\n*** Add File: c.ts\n*** End Patch' } })).toEqual(['/p/a.ts', '/etc/b.ts', 'c.ts']);
    expect(editPathsOf({ rawInput: { diff: '--- a/src/x.ts\n+++ b/src/x.ts\n@@\n-1\n+2' } })).toEqual(['src/x.ts']);
  });
});
