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
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Write(*.md)', 'Edit(//etc/hosts)'] } };
    expect(await hook(pre('Write', 'default', '/proj/README.md'), 't', { signal })).toEqual({ continue: true });
    expect(await hook(pre('Write', 'default', '/proj/a.ts'), 't', { signal })).toEqual(ASK);
    expect(await hook(pre('Edit', 'default', '/etc/hosts'), 't', { signal })).toEqual({ continue: true });
    files['/home/.claude/settings.json'] = { permissions: { allow: ['Edit(**)', 'Write()'] } };
    expect(await hook(pre('Edit', 'default', '/proj/a/b.ts'), 't', { signal })).toEqual({ continue: true });
  });
  it('reads the three settings files and ignores non-edit rules and junk', () => {
    expect(settingsPaths('/p', '/h')).toEqual(['/h/.claude/settings.json', '/p/.claude/settings.json', '/p/.claude/settings.local.json']);
    const read = () => ({ permissions: { allow: ['Bash(git status:*)', 'Read', 42, 'WebFetch(domain:x)'] } });
    expect([...allowedEditTools(['/a'], read)]).toEqual([]);
  });
});
