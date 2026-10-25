import { describe, expect, it } from 'vitest';
import type { SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import { FakeTransport, type Fixture } from './fake-transport.js';
import { makeDriver, startOpts } from './driver-harness.js';

const cmd = (name: string, builtin?: true): SlashCommand => ({ name, description: `does ${name}`, argumentHint: '', ...(builtin ? { builtin } : {}) });
const idle = (extra: Partial<Fixture> = {}): Fixture => ({ name: 'loaded', sdkVersion: '0.3.296', steps: [{ kind: 'awaitGate' }], ...extra });
const usage = { categories: [{ name: 'Messages', tokens: 1, kind: 'used' }], totalTokens: 1, maxTokens: 10, memoryFiles: [{ path: '/p/CLAUDE.md', tokens: 5 }] };
const hook = { event: 'PreToolUse', matcher: 'Bash', source: 'projectSettings', sourceLabel: 'Project settings', type: 'command', displayText: 'echo hi', commandText: 'echo hi' };

describe('IDX-239: ClaudeDriver.cliLoaded', () => {
  it('asks the live CLI for commands, agents, hooks and memory files, and starts nothing when there is no process', async () => {
    const t = new FakeTransport(idle({
      commands: [cmd('review'), cmd('help', true)], agents: [{ name: 'Explore', description: 'Finds things' }],
      hooksListing: { hooks: [hook] }, contextFull: usage,
    }));
    const { driver } = makeDriver(t);
    expect(await driver.cliLoaded()).toBeNull();
    await driver.start(startOpts);
    const r = (await driver.cliLoaded())!;
    const g = (k: string) => r.groups.find((x) => x.kind === k)!;
    expect(g('memory').items).toEqual([{ name: 'CLAUDE.md', detail: '/p/CLAUDE.md', path: '/p/CLAUDE.md' }]);
    expect(g('hooks').items[0]).toMatchObject({ name: 'PreToolUse · Bash', detail: 'echo hi', source: 'Project settings' });
    expect(g('skills').items.map((i) => i.name)).toEqual(['/review']);
    expect(g('commands').items.map((i) => i.name)).toEqual(['/help']);
    expect(g('agents').items).toEqual([{ name: 'Explore', detail: 'Finds things' }]);
    expect(t.last.calls.filter((c) => c.method === 'getContextUsage').map((c) => c.args)).toEqual([[{ detail: 'full' }]]);
    await driver.stop();
  });
  it('an SDK without hooks listing, or a source that rejects, makes only that group "not reported"', async () => {
    const t = new FakeTransport(idle({ commands: [cmd('review')], hooksListing: 'missing' })); // no contextFull: getContextUsage full rejects in the fake
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    const r = (await driver.cliLoaded())!;
    const status = Object.fromEntries(r.groups.map((x) => [x.kind, x.status]));
    expect(status).toEqual({ memory: 'notReported', hooks: 'notReported', skills: 'listed', agents: 'listed', commands: 'listed' });
    await driver.stop();
  });
  it('the fake refuses a hook row or an agent with the wrong shape, like the SDK types', async () => {
    const t = new FakeTransport(idle({ hooksListing: { hooks: [{ event: 'Stop' }] }, agents: [{ name: 'x' } as never] }));
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await expect(t.last.getHooksListing!()).rejects.toThrow(/needs event, source and type/);
    await expect(t.last.supportedAgents()).rejects.toThrow(/name and description/);
    const r = (await driver.cliLoaded())!; // both rejected: the groups say so instead of "none"
    expect(r.groups.find((x) => x.kind === 'hooks')!.status).toBe('notReported');
    expect(r.groups.find((x) => x.kind === 'agents')!.status).toBe('notReported');
    await driver.stop();
  });
});
