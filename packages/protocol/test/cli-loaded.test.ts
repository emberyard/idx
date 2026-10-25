import { describe, expect, it } from 'vitest';
import { claudeCliLoaded, commandsOnlyLoaded } from '../src/cli-loaded.js';
import { CLI_FEATURES, CLI_LOADED } from '../src/config.js';
import { CliLoaded } from '../src/schemas/entities.js';

const kinds = (r: CliLoaded) => Object.fromEntries(r.groups.map((g) => [g.kind, g.status]));

describe('IDX-239: CLI_LOADED table', () => {
  it('has one row per CLI of CLI_FEATURES and a heading, empty line and edit hint per kind', () => {
    expect(Object.keys(CLI_LOADED.cli).sort()).toEqual([...CLI_FEATURES.clis].sort());
    for (const k of CLI_LOADED.order) { expect(CLI_LOADED.labels[k]).toBeTruthy(); expect(CLI_LOADED.empty[k]).toBeTruthy(); expect(CLI_LOADED.editHint[k]).toBeTruthy(); }
  });
});

describe('IDX-239: claudeCliLoaded', () => {
  it('splits the CLI\'s own commands from skills/custom commands by the `builtin` flag and keeps order', () => {
    const r = claudeCliLoaded({ commands: [{ name: 'review', description: 'Review\n a PR' }, { name: 'help', builtin: true }] }, 's1', 5);
    expect(CliLoaded.parse(r)).toEqual(r);
    expect(r.groups.map((g) => g.kind)).toEqual(CLI_LOADED.order);
    expect(r.groups.find((g) => g.kind === 'skills')!.items).toEqual([{ name: '/review', detail: 'Review a PR' }]);
    expect(r.groups.find((g) => g.kind === 'commands')!.items).toEqual([{ name: '/help', scope: 'builtin' }]);
  });
  it('a missing or wrong-shaped part is "not reported", an empty list is "listed" with no items', () => {
    const r = claudeCliLoaded({ commands: 'nope', agents: [], hooks: { hooks: 'x' }, memoryFiles: undefined }, 's1', 5);
    expect(kinds(r)).toEqual({ memory: 'notReported', hooks: 'notReported', skills: 'notReported', agents: 'listed', commands: 'notReported' });
  });
  it('hooks: name from event and matcher, source from the CLI\'s label, disabled kept; rows without an event are dropped', () => {
    const r = claudeCliLoaded({ hooks: { hooks: [{ event: 'Stop', matcher: '', sourceLabel: 'User settings', displayText: 'notify', disabled: true }, { event: 'PreToolUse', matcher: 'Bash', sourceLabel: 'Plugin', pluginName: 'p', commandText: 'x' }, { matcher: 'orphan' }] } }, 's', 1);
    expect(r.groups.find((g) => g.kind === 'hooks')!.items).toEqual([
      { name: 'Stop', detail: 'notify', source: 'User settings', disabled: true },
      { name: 'PreToolUse · Bash', detail: 'x', source: 'Plugin · p' },
    ]);
  });
  it('memory files carry their path (the editor opens it) and a short name', () => {
    const r = claudeCliLoaded({ memoryFiles: [{ path: '/home/me/.claude/CLAUDE.md', tokens: 3 }, '/p/CLAUDE.md', { path: 7 }] }, 's', 1);
    expect(r.groups[0]!.items).toEqual([
      { name: 'CLAUDE.md', detail: '/home/me/.claude/CLAUDE.md', path: '/home/me/.claude/CLAUDE.md' },
      { name: 'CLAUDE.md', detail: '/p/CLAUDE.md', path: '/p/CLAUDE.md' },
    ]);
  });
  it('lists at most itemsMax rows and counts the rest', () => {
    const many = Array.from({ length: CLI_LOADED.itemsMax + 3 }, (_, i) => ({ name: `a${i}`, description: 'd' }));
    const g = claudeCliLoaded({ agents: many }, 's', 1).groups.find((x) => x.kind === 'agents')!;
    expect(g.items).toHaveLength(CLI_LOADED.itemsMax);
    expect(g.more).toBe(3);
  });
});

describe('IDX-239: commandsOnlyLoaded (Gemini, Grok, Cursor)', () => {
  it('lists the advertised commands with a slash and says "not reported" for everything else', () => {
    const r = commandsOnlyLoaded([{ name: 'memory', description: 'Show memory' }, { name: '/hooks' }], 's', 'gemini', 1);
    expect(kinds(r)).toEqual({ memory: 'notReported', hooks: 'notReported', skills: 'notReported', agents: 'notReported', commands: 'listed' });
    expect(r.groups.find((g) => g.kind === 'commands')!.items.map((i) => i.name)).toEqual(['/memory', '/hooks']);
  });
  it('a CLI that has not advertised commands yet (null) reports nothing at all', () => {
    expect(Object.values(kinds(commandsOnlyLoaded(null, 's', 'antigravity', 1))).every((s) => s === 'notReported')).toBe(true);
  });
});
