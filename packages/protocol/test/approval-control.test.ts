import { describe, expect, it } from 'vitest';
import { APPROVAL_AGENTS, APPROVAL_CONTROL, approvalAgentOf, approvalControlOf } from '../src/config-approval-control.js';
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
