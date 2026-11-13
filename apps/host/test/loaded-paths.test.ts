import { describe, expect, it } from 'vitest';
import { claudeCliLoaded } from '@idx/protocol/cli-loaded';
import { locateLoaded } from '../src/sessions/loaded-paths.js';

const folders = { project: '/work/app', config: '/home/me/.claude' };

describe('IDX-239: locateLoaded', () => {
  it('names only files that exist: project first, then the account folder; a plugin item keeps no path', () => {
    const have = new Set(['/work/app/.claude/skills/deploy/SKILL.md', '/home/me/.claude/commands/ns/fix.md', '/home/me/.claude/agents/Explore.md', '/home/me/.claude/skills/deploy/SKILL.md']);
    const loaded = claudeCliLoaded({
      commands: [{ name: 'deploy', description: 'd' }, { name: 'ns:fix', description: 'f' }, { name: 'plug:thing', description: 't' }],
      agents: [{ name: 'Explore', description: 'e' }, { name: 'Ghost', description: 'g' }],
      memoryFiles: [{ path: '/work/app/CLAUDE.md' }, { path: '/home/me/.claude/CLAUDE.md' }, { path: '/etc/other/CLAUDE.md' }],
    }, 's', 1);
    const r = locateLoaded(loaded, folders, (p) => have.has(p));
    const items = (k: string) => r.groups.find((g) => g.kind === k)!.items;
    expect(items('skills')).toEqual([
      { name: '/deploy', detail: 'd', path: '/work/app/.claude/skills/deploy/SKILL.md', scope: 'project' },
      { name: '/ns:fix', detail: 'f', path: '/home/me/.claude/commands/ns/fix.md', scope: 'user' },
      { name: '/plug:thing', detail: 't' },
    ]);
    expect(items('agents').map((i) => [i.name, i.path, i.scope])).toEqual([['Explore', '/home/me/.claude/agents/Explore.md', 'user'], ['Ghost', undefined, undefined]]);
    expect(items('memory').map((i) => i.scope)).toEqual(['project', 'user', undefined]);
  });
  it('a name that walks out with .. is not opened as a file of that folder', () => {
    const loaded = claudeCliLoaded({ commands: [{ name: 'deploy' }, { name: '../../etc/passwd' }] }, 's', 1);
    const r = locateLoaded(loaded, folders, () => true);
    const items = r.groups.find((g) => g.kind === 'skills')!.items;
    expect(items.find((i) => i.name.includes('deploy'))?.path).toContain('/.claude/');
    expect(items.find((i) => i.name.includes('..'))?.path).toBeUndefined();
  });
  it('a built-in command is never given a file', () => {
    const r = locateLoaded(claudeCliLoaded({ commands: [{ name: 'help', builtin: true }] }, 's', 1), folders, () => true);
    expect(r.groups.find((g) => g.kind === 'commands')!.items[0]).not.toHaveProperty('path');
  });
});
