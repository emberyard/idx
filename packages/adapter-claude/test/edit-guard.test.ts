import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allowedEditTools, askModeGuardHook, settingsPaths } from '../src/edit-guard.js';

const signal = new AbortController().signal;
const pre = (tool: string, mode: string | undefined, file = '/proj/a.ts') => ({
  session_id: 'x', transcript_path: '/t', cwd: '/proj', hook_event_name: 'PreToolUse' as const,
  tool_name: tool, tool_input: { file_path: file }, tool_use_id: 't', ...(mode === undefined ? {} : { permission_mode: mode }),
});
const ASK = { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: expect.any(String) } };

describe('ask-mode guard (regression: a plugin hook answering "allow" let edits run unasked in Ask first)', () => {
  it('in Ask first (CLI default) every file edit asks, so it reaches IDX\'s permission card', async () => {
    const hook = askModeGuardHook('/proj', () => undefined, '/home');
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
      expect(await hook(pre(tool, 'default'), 't', { signal })).toEqual(ASK);
    }
  });
  it('stays out of every other mode (the mode the CLI really runs in, e.g. after plan approval)', async () => {
    const hook = askModeGuardHook('/proj', () => undefined, '/home');
    for (const mode of ['acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions', undefined]) {
      expect(await hook(pre('Edit', mode), 't', { signal })).toEqual({ continue: true });
    }
    expect(await hook(pre('Bash', 'default'), 't', { signal })).toEqual({ continue: true });
  });
  it('respects the user\'s own Edit/Write allow rules (user, project and local settings, read fresh)', async () => {
    const files: Record<string, unknown> = {};
    const read = (p: string) => files[p];
    const hook = askModeGuardHook('/proj', read, '/home');
    files['/proj/.claude/settings.local.json'] = { permissions: { allow: ['Write'] } };
    expect(await hook(pre('Write', 'default'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('Edit', 'default'), 't', { signal })).toEqual(ASK);
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Edit(src/**)'] } };
    expect(await hook(pre('MultiEdit', 'default', '/proj/src/a.ts'), 't', { signal })).toEqual({ continue: true }); // Edit rules cover all edit tools, inside their path scope
  });
  it('a scoped rule only exempts paths inside its scope (IDX-1411: Edit(docs/**) must not switch the guard off everywhere)', async () => {
    const files: Record<string, unknown> = { '/home/.claude/settings.json': { permissions: { allow: ['Edit(docs/**)'] } } };
    const hook = askModeGuardHook('/proj', (p) => files[p], '/home');
    expect(await hook(pre('Edit', 'default', '/proj/docs/a.md'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('MultiEdit', 'default', '/proj/docs/deep/a.md'), 't', { signal })).toEqual({ continue: true });
    for (const file of ['/proj/.claude/settings.json', '/proj/a.ts', '/x/docs/a.md', '/proj/docs/../.claude/hooks/h.sh', '../x', '/proj/../x/docs/a.md']) {
      expect(await hook(pre('Edit', 'default', file), 't', { signal })).toEqual(ASK);
    }
    // IDX-1411 review: only Edit(path) takes a path in Claude Code; Write/MultiEdit/NotebookEdit(path) match nothing, so the guard still asks.
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Write(*.md)', 'MultiEdit(src/**)', 'NotebookEdit(**)', 'Edit(//etc/hosts)'] } };
    expect(await hook(pre('Write', 'default', '/proj/README.md'), 't', { signal })).toEqual(ASK);
    expect(await hook(pre('MultiEdit', 'default', '/proj/src/a.ts'), 't', { signal })).toEqual(ASK);
    expect(await hook(pre('NotebookEdit', 'default', '/proj/a.ipynb'), 't', { signal })).toEqual(ASK);
    expect(await hook(pre('Edit', 'default', '/etc/hosts'), 't', { signal })).toEqual({ continue: true });
    // `Edit(*)` and `Edit(**)` mean under the working folder, not everywhere.
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Edit(**)'] } };
    expect(await hook(pre('Edit', 'default', '/proj/a/b.ts'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('Edit', 'default', '/x/a.ts'), 't', { signal })).toEqual(ASK);
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Edit(*)'] } };
    expect(await hook(pre('Edit', 'default', '/x/a.ts'), 't', { signal })).toEqual(ASK);
    expect(await hook(pre('Edit', 'default', '/proj/a.ts'), 't', { signal })).toEqual({ continue: true });
  });
  it('a bare Edit/Write means everywhere, except under a .claude folder, which always asks (IDX-1411 review)', async () => {
    const files: Record<string, unknown> = { '/home/.claude/settings.json': { permissions: { allow: ['Edit', 'Write'] } } };
    const hook = askModeGuardHook('/proj', (p) => files[p], '/home');
    expect(await hook(pre('Edit', 'default', '/x/a.ts'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('Write', 'default', '/proj/a.ts'), 't', { signal })).toEqual({ continue: true });
    for (const f of ['/proj/.claude/settings.json', '/proj/.claude/hooks/h.sh', '/proj/sub/.claude/agents/a.md', '/home/.claude/settings.json']) {
      expect(await hook(pre('Edit', 'default', f), 't', { signal })).toEqual(ASK);
      expect(await hook(pre('Write', 'default', f), 't', { signal })).toEqual(ASK);
    }
  });
  it('the CLI\'s own protected paths always ask, case-insensitively, even under a bare Edit (IDX-1411 round 2)', async () => {
    const files: Record<string, unknown> = { '/home/.claude/settings.json': { permissions: { allow: ['Edit', 'Write'] } } };
    const hook = askModeGuardHook('/proj', (p) => files[p], '/home');
    for (const f of ['/proj/.git/config', '/proj/.GIT/HEAD', '/proj/.husky/pre-commit', '/proj/.vscode/tasks.json', '/proj/.idea/a.xml', '/proj/.devcontainer/d.json',
      '/proj/.config/git/ignore', '/proj/.zshrc', '/proj/.BashRC', '/proj/.profile', '/proj/.envrc', '/proj/.npmrc', '/proj/.yarnrc.yml', '/proj/.pnpmfile.cjs',
      '/proj/.mcp.json', '/proj/.claude.json', '/proj/.gitconfig', '/proj/.gitmodules', '/proj/.pre-commit-config.yaml', '/proj/lefthook.yml', '/proj/sub/.Zprofile']) {
      expect(await hook(pre('Edit', 'default', f), 't', { signal }), f).toEqual(ASK);
      expect(await hook(pre('Write', 'default', f), 't', { signal }), f).toEqual(ASK);
    }
    expect(await hook(pre('Edit', 'default', '/proj/src/gitignore-notes.ts'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('Edit', 'default', '/proj/.github/x.yml'), 't', { signal })).toEqual({ continue: true });
  });
  it('a /path rule is anchored at ~/.claude in user settings and at the project root in project settings', async () => {
    const files: Record<string, unknown> = { '/home/.claude/settings.json': { permissions: { allow: ['Edit(/docs/**)'] } } };
    const hook = askModeGuardHook('/proj', (p) => files[p], '/home');
    expect(await hook(pre('Edit', 'default', '/proj/docs/a.md'), 't', { signal })).toEqual(ASK);
    delete files['/home/.claude/settings.json'];
    files['/proj/.claude/settings.json'] = { permissions: { allow: ['Edit(/docs/**)'] } };
    expect(await hook(pre('Edit', 'default', '/proj/docs/a.md'), 't', { signal })).toEqual({ continue: true });
    files['/proj/.claude/settings.local.json'] = { permissions: { allow: ['Edit(/src/**)'] } };
    expect(await hook(pre('Edit', 'default', '/proj/src/a.ts'), 't', { signal })).toEqual({ continue: true });
  });
  it('uses the guard\'s own folder, not the cwd the hook input claims', async () => {
    const files: Record<string, unknown> = { '/proj/.claude/settings.json': { permissions: { allow: ['Edit(/docs/**)'] } }, '/other/.claude/settings.json': { permissions: { allow: ['Edit(/docs/**)'] } } };
    const hook = askModeGuardHook('/proj', (p) => files[p], '/home');
    const input = { ...pre('Edit', 'default', '/other/docs/a.md'), cwd: '/other' };
    expect(await hook(input, 't', { signal })).toEqual(ASK);
    expect(await hook({ ...pre('Edit', 'default', '/proj/docs/a.md'), cwd: '/other' }, 't', { signal })).toEqual({ continue: true });
  });
  it('a symlink out of the allowed folder asks: the written path and its real path must both match', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-guard-'));
    try {
      const proj = realpathSync(root);
      mkdirSync(join(proj, 'docs')); mkdirSync(join(proj, 'outside'));
      symlinkSync(join(proj, 'outside'), join(proj, 'docs', 'link'));
      const files: Record<string, unknown> = { [join(proj, '.claude', 'settings.json')]: { permissions: { allow: ['Edit(docs/**)'] } } };
      const hook = askModeGuardHook(proj, (p) => files[p], '/home');
      const at = (f: string) => ({ ...pre('Edit', 'default', f), cwd: proj });
      expect(await hook(at(join(proj, 'docs', 'a.md')), 't', { signal })).toEqual({ continue: true });
      expect(await hook(at(join(proj, 'docs', 'link', 'a.md')), 't', { signal })).toEqual(ASK);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('reads the three settings files and ignores non-edit rules and junk', () => {
    expect(settingsPaths('/p', '/h')).toEqual(['/h/.claude/settings.json', '/p/.claude/settings.json', '/p/.claude/settings.local.json']);
    const read = () => ({ permissions: { allow: ['Bash(git status:*)', 'Read', 42, 'WebFetch(domain:x)'] } });
    expect([...allowedEditTools(['/a'], read)]).toEqual([]);
  });
});
