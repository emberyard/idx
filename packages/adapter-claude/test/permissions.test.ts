import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { DriverPermission, PermissionResolution } from '@idx/protocol/driver';
import { PermissionBroker, UnknownPermissionError } from '../src/permissions.js';
import { CLAUDE_PARITY } from '@idx/protocol/config';

type Opts = Parameters<CanUseTool>[2];
const opts = (over: Partial<Opts> = {}): Opts => ({ signal: new AbortController().signal, toolUseID: 'toolu_1', requestId: 'req_1', ...over });
function harness() {
  const requests: DriverPermission[] = [];
  const resolved: Array<{ id: string; resolvedAs: PermissionResolution }> = [];
  const broker = new PermissionBroker('idx-s1', { onRequest: (p) => requests.push(p), onResolved: (id, resolvedAs) => resolved.push({ id, resolvedAs }) });
  return { broker, requests, resolved };
}

describe('PermissionBroker core', () => {
  it('parks a request as a DriverPermission and allows with the original input', async () => {
    const { broker, requests, resolved } = harness();
    const pending = broker.canUseTool('Bash', { command: 'ls' }, opts({ title: 'Claude wants to run ls', blockedPath: '/etc' }));
    expect(requests).toEqual([{
      id: 'req_1', sessionId: 'idx-s1', tool: 'Bash', input: { command: 'ls' }, suggestions: [], toolUseId: 'toolu_1',
      title: 'Claude wants to run ls', description: undefined, displayName: undefined, blockedPath: '/etc', decisionReason: undefined,
      allowAlways: true, defaultToNo: false, isQuestion: false,
    }]);
    expect(broker.pendingCount).toBe(1);
    broker.answer('req_1', { decision: 'allow' });
    await expect(pending).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'allow' }]);
    expect(broker.pendingCount).toBe(0);
  });
  it('denies with a message Claude can read', async () => {
    const { broker } = harness();
    const pending = broker.canUseTool('Bash', { command: 'rm -rf /' }, opts());
    broker.answer('req_1', { decision: 'deny', message: 'Archive instead' });
    await expect(pending).resolves.toEqual({ behavior: 'deny', message: 'Archive instead' });
  });
  it('cancels on abort signal', async () => {
    const { broker, resolved } = harness();
    const ac = new AbortController();
    const pending = broker.canUseTool('Bash', {}, opts({ signal: ac.signal }));
    ac.abort();
    await expect(pending).resolves.toMatchObject({ behavior: 'deny' });
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'cancelled' }]);
  });
  it('an already-aborted signal denies immediately', async () => {
    const { broker, resolved } = harness();
    const ac = new AbortController();
    ac.abort();
    const pending = broker.canUseTool('Bash', {}, opts({ signal: ac.signal }));
    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('hung')), 200)),
    ]);
    expect(result).toMatchObject({ behavior: 'deny', interrupt: true });
    expect(broker.pendingCount).toBe(0);
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'cancelled' }]);
  });
  it('a host error while showing the card does not leave it pending', async () => {
    const broker = new PermissionBroker('idx-s1', { onRequest: () => { throw new Error('host blew up'); }, onResolved: () => undefined });
    await expect(broker.canUseTool('Bash', {}, opts())).rejects.toThrow('host blew up');
    expect(broker.pendingCount).toBe(0);
  });
  it('dedupes redelivered requestIds', () => {
    const { broker, requests } = harness();
    const a = broker.canUseTool('Bash', {}, opts());
    const b = broker.canUseTool('Bash', {}, opts());
    expect(a).toBe(b);
    expect(requests).toHaveLength(1);
  });
  it('cancelAll denies everything with interrupt', async () => {
    const { broker } = harness();
    const pending = broker.canUseTool('Bash', {}, opts());
    broker.cancelAll('Interrupted by the user');
    await expect(pending).resolves.toEqual({ behavior: 'deny', message: 'Interrupted by the user', interrupt: true });
  });
  it('throws for unknown ids', () => {
    expect(() => harness().broker.answer('nope', { decision: 'allow' })).toThrow(UnknownPermissionError);
  });
});

describe('PermissionBroker plan approval and questions (IDX-64)', () => {
  it('ExitPlanMode allow with a mode carries an SDK setMode update for the session', async () => {
    const { broker } = harness();
    const plan = { plan: '# Plan\n1. Create hello.sh' };
    const pending = broker.canUseTool('ExitPlanMode', plan, opts());
    broker.answer('req_1', { decision: 'allow', mode: 'accept-edits' });
    await expect(pending).resolves.toEqual({
      behavior: 'allow', updatedInput: plan, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    });
  });
  it('"Approve and ask for each edit" maps to the SDK default mode', async () => {
    const { broker } = harness();
    const pending = broker.canUseTool('ExitPlanMode', { plan: 'p' }, opts());
    broker.answer('req_1', { decision: 'allow', mode: 'ask' });
    await expect(pending).resolves.toMatchObject({ updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] });
  });
  it('AskUserQuestion allow passes the questions through with answers (multi-select joined with ", ")', async () => {
    const { broker } = harness();
    const questions = [
      { question: 'Which format?', header: 'Format', multiSelect: false, options: [{ label: 'Summary', description: '' }, { label: 'Detailed', description: '' }] },
      { question: 'Which sections?', header: 'Sections', multiSelect: true, options: [{ label: 'Intro', description: '' }, { label: 'End', description: '' }] },
    ];
    const pending = broker.canUseTool('AskUserQuestion', { questions }, opts());
    broker.answer('req_1', { decision: 'allow', answers: { 'Which format?': 'Summary', 'Which sections?': ['Intro', 'End'] } });
    await expect(pending).resolves.toEqual({
      behavior: 'allow', updatedInput: { questions, answers: { 'Which format?': 'Summary', 'Which sections?': 'Intro, End' } },
    });
  });
});

describe('IDX-1736 Auto mode could not check the call', () => {
  it('reaches the card marked unchecked, with no "always" and a plain reason; Always answers this one call only', async () => {
    const { broker, requests, resolved } = harness();
    const pending = broker.canUseTool('Bash', { command: 'npm publish' }, opts({ autoModeUnchecked: true, suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' }] }));
    expect(requests[0]).toMatchObject({ autoModeUnchecked: true, allowAlways: false, decisionReason: CLAUDE_PARITY.autoModeUnchecked.reason });
    broker.answer('req_1', { decision: 'always' });
    await expect(pending).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'npm publish' } });
    expect(resolved).toEqual([{ id: 'req_1', resolvedAs: 'allow' }]);
  });
  it('an ordinary request carries no mark (and keeps the CLI\'s own reason)', () => {
    const { broker, requests } = harness();
    void broker.canUseTool('Bash', { command: 'ls' }, opts({ decisionReason: 'rule' }));
    expect(requests[0]).not.toHaveProperty('autoModeUnchecked');
    expect(requests[0]!.decisionReason).toBe('rule');
    expect(requests[0]!.allowAlways).toBe(true);
  });
});

