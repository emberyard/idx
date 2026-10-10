import type { CanUseTool, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { DriverPermission } from '@idx/protocol/driver';
import { alwaysRules, PermissionBroker } from '../src/permissions.js';

type Opts = Parameters<CanUseTool>[2];
const opts = (over: Partial<Opts> = {}): Opts => ({ signal: new AbortController().signal, toolUseID: 'toolu_1', requestId: 'req_1', ...over });
const sessionRule: PermissionUpdate = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'session' };
const localRule: PermissionUpdate = { ...sessionRule, destination: 'localSettings' };
const dirs: PermissionUpdate = { type: 'addDirectories', directories: ['/tmp/x'], destination: 'session' };

describe('always + questions', () => {
  it('alwaysRules: localSettings suggestions win', () => {
    expect(alwaysRules([sessionRule, localRule])).toEqual([localRule]);
  });
  it('alwaysRules: re-targets addRules to localSettings, keeps others', () => {
    expect(alwaysRules([sessionRule, dirs])).toEqual([localRule, dirs]);
  });
  it('alwaysRules: undefined without suggestions', () => {
    expect(alwaysRules([])).toBeUndefined();
  });
  it('always returns updatedPermissions and resolves as always', async () => {
    const resolved: string[] = [];
    const broker = new PermissionBroker('s', { onRequest: () => {}, onResolved: (_id, r) => resolved.push(r) });
    const p = broker.canUseTool('Bash', { command: 'npm test' }, opts({ suggestions: [sessionRule] }));
    broker.answer('req_1', { decision: 'always' });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' }, updatedPermissions: [localRule] });
    expect(resolved).toEqual(['always']);
  });
  it('always without suggestions remembers the exact call in memory', async () => {
    const requests: DriverPermission[] = [];
    const broker = new PermissionBroker('s', { onRequest: (p) => requests.push(p), onResolved: () => {} });
    const first = broker.canUseTool('WebFetch', { url: 'https://example.com' }, opts());
    broker.answer('req_1', { decision: 'always' });
    await first;
    await expect(broker.canUseTool('WebFetch', { url: 'https://example.com' }, opts({ requestId: 'req_2' })))
      .resolves.toEqual({ behavior: 'allow', updatedInput: { url: 'https://example.com' } });
    expect(requests).toHaveLength(1);
  });
  it('suppressAlwaysAllowRule downgrades always to a one-time allow', async () => {
    const resolved: string[] = [];
    const broker = new PermissionBroker('s', { onRequest: () => {}, onResolved: (_id, r) => resolved.push(r) });
    const p = broker.canUseTool('Bash', { command: 'x' }, opts({ suggestions: [sessionRule], suppressAlwaysAllowRule: true }));
    broker.answer('req_1', { decision: 'always' });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { command: 'x' } });
    expect(resolved).toEqual(['allow']);
  });
  it('AskUserQuestion: flags isQuestion and merges answers into updatedInput', async () => {
    const requests: DriverPermission[] = [];
    const broker = new PermissionBroker('s', { onRequest: (p) => requests.push(p), onResolved: () => {} });
    const questions = [{ question: 'Which DB?', header: 'DB', options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }], multiSelect: false }];
    const p = broker.canUseTool('AskUserQuestion', { questions }, opts());
    expect(requests[0]).toMatchObject({ isQuestion: true, allowAlways: false });
    broker.answer('req_1', { decision: 'allow', answers: { 'Which DB?': 'SQLite' } });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { questions, answers: { 'Which DB?': 'SQLite' } } });
  });
  it('AskUserQuestion: joins multi-select answers with ", " (sdk-tools.d.ts types answers as strings)', async () => {
    const broker = new PermissionBroker('s', { onRequest: () => {}, onResolved: () => {} });
    const p = broker.canUseTool('AskUserQuestion', { questions: [] }, opts());
    broker.answer('req_1', { decision: 'allow', answers: { 'Which?': ['A', 'B'] }, response: 'free text' });
    await expect(p).resolves.toEqual({ behavior: 'allow', updatedInput: { questions: [], answers: { 'Which?': 'A, B' }, response: 'free text' } });
  });
});
