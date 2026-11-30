import { describe, expect, it } from 'vitest';
import { APPROVAL_AGENTS, APPROVAL_CONTROL, approvalAgentOf, approvalControlOf, pickWorkerAccount } from '../src/config-approval-control.js';
import { AGENT_CHOICE_LABEL } from '../src/config.js';

describe('IDX-1271 phase 2: which agents\' approvals the app controls', () => {
  it('one row per agent, each with evidence; Claude and Grok (IDX-1272) are controlled, Antigravity\'s terminal is not', () => {
    expect(Object.keys(APPROVAL_CONTROL).sort()).toEqual([...APPROVAL_AGENTS].sort());
    expect(Object.keys(AGENT_CHOICE_LABEL).sort()).toEqual([...APPROVAL_AGENTS].sort());
    for (const r of Object.values(APPROVAL_CONTROL)) expect(r.evidence.length).toBeGreaterThan(20);
    expect(approvalControlOf('claude')).toBe('controlled');
    expect(approvalControlOf('grok')).toBe('controlled');
    // IDX-1269: real Ask-first rm runs on 21 Nov moved these to controlled; DeepSeek Harness is still unchecked.
    for (const a of ['codex', 'gemini', 'cursor', 'kimi', 'opencode'] as const) expect(approvalControlOf(a), a).toBe('controlled');
    expect(approvalControlOf('dsh')).toBe('unverified');
  });
  it('an Antigravity account on the Gemini kind is Antigravity; unknown kinds are unverified', () => {
    expect(approvalAgentOf('gemini', 'antigravity-google')).toBe('antigravity');
    expect(approvalControlOf('gemini', 'antigravity-default')).toBe('not_controlled');
    expect(approvalControlOf('gemini', 'gemini-default')).toBe('controlled');
    expect(approvalControlOf('shell')).toBe('unverified');
  });
});

describe('IDX-1271 phase 2: the server in ACP shape, and read tools by any agent naming', () => {
  it('acpMcpServers: stdio with env as name/value pairs; none = empty list', async () => {
    const { acpMcpServers } = await import('../src/driver.js');
    expect(acpMcpServers(undefined)).toEqual([]);
    expect(acpMcpServers({ name: 'idx', command: '/n', args: ['/b.js', '--data-dir', '/d'], env: { IDX_CHAT_ID: 'c', IDX_CHAT_TOKEN: 't' }, readTools: [] }))
      .toEqual([{ name: 'idx', command: '/n', args: ['/b.js', '--data-dir', '/d'], env: [{ name: 'IDX_CHAT_ID', value: 'c' }, { name: 'IDX_CHAT_TOKEN', value: 't' }] }]);
  });
  it('idxReadToolOf: only the app server\'s read tools, under the three namings agents use', async () => {
    const { idxReadToolOf } = await import('../src/config-control.js');
    const reads = ['idx_swarm', 'idx_workers'];
    for (const n of ['mcp__idx__idx_swarm', 'mcp_idx_idx_swarm', 'idx__idx_swarm', 'idx-idx_swarm:']) expect(idxReadToolOf(n, 'idx', reads)).toBe('idx_swarm');
    expect(idxReadToolOf('mcp__idx__idx_worker_start', 'idx', reads)).toBeNull();
    expect(idxReadToolOf('mcp__other__idx_swarm', 'idx', reads)).toBeNull();
    expect(idxReadToolOf('Bash', 'idx', reads)).toBeNull();
  });
});

describe('IDX-1286: which account a worker runs on', () => {
  const anti = { id: 'anti', provider: 'gemini', kind: 'antigravity-default' };
  const gem = { id: 'gem', provider: 'gemini', kind: 'gemini-default' };
  it('skips accounts that cannot run workers and picks the agent\'s own', () => {
    expect(pickWorkerAccount('gemini', [anti, gem])).toEqual({ account: gem, control: 'controlled' });
    expect(pickWorkerAccount('gemini', [gem, anti]).account).toBe(gem);
  });
  it('uses a named account as given, even if it cannot run workers (so the refusal names it)', () => {
    expect(pickWorkerAccount('gemini', [anti, gem], 'anti')).toEqual({ account: anti, control: 'not_controlled' });
  });
  it('with only accounts that cannot run, returns the first one with its reason; with none, nothing', () => {
    expect(pickWorkerAccount('gemini', [anti])).toEqual({ account: anti, control: 'not_controlled' });
    expect(pickWorkerAccount('claude', [anti, gem]).account).toBeUndefined();
  });
});
