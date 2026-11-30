import { describe, expect, it } from 'vitest';
import { ACP_CATALOG, ACP_COPY, ACP_UPDATE_MANUAL, ACP_USAGE, acpMark, isolationOf, usageWhy, validateAcpArgs, validateAcpCommand, validateAcpEnv, validateAcpHomeEnv } from '../src/config-acp-agents.js';

const FIRST_CLASS = ['antigravity-acp', 'claude-acp', 'codex-acp', 'cursor', 'gemini', 'grok-build', 'kimi', 'kimi-code', 'opencode', 'opencode-v2'];

describe('added agents: command checks and the registry list', () => {
  it('keeps the registry list and leaves out agents this app already ships', () => {
    expect(ACP_CATALOG).toHaveLength(36);
    expect(ACP_CATALOG.map((e) => e.id)).not.toEqual(expect.arrayContaining(FIRST_CLASS));
    const pi = ACP_CATALOG.find((e) => e.id === 'pi-acp');
    expect(pi).toMatchObject({ command: 'npx', args: ['pi-acp@0.0.35'], version: '0.0.35' });
    const pool = ACP_CATALOG.find((e) => e.id === 'poolside');
    expect(pool).toMatchObject({ command: 'pool-darwin-arm64', altCommand: 'pool-darwin-amd64' });
    for (const e of ACP_CATALOG) {
      expect(e.version.length, e.id).toBeGreaterThan(0);
      expect(e.mark.length, e.id).toBeGreaterThan(0);
      expect(e.note, e.id).not.toMatch(/\bCLI\b|IDX-\d/);
      expect(validateAcpCommand(e.command).ok, e.id).toBe(true);
    }
  });

  it('refuses a shell, a relative path, quotes, and a blank name mark falls back', () => {
    expect(validateAcpCommand('')).toEqual({ ok: false, error: ACP_COPY.commandEmpty });
    expect(validateAcpCommand('bash -c echo').ok).toBe(false);
    expect(validateAcpCommand('../bin/agent').ok).toBe(false);
    expect(validateAcpCommand('bin/agent')).toEqual({ ok: false, error: ACP_COPY.commandRelative });
    expect(validateAcpCommand('/usr/local/bin/agent')).toEqual({ ok: true, value: '/usr/local/bin/agent' });
    expect(validateAcpArgs('"keep quotes"')).toEqual({ ok: false, error: ACP_COPY.quotes });
    expect(validateAcpArgs('a b')).toEqual({ ok: true, value: ['a', 'b'] });
    expect(validateAcpEnv('not a pair').ok).toBe(false);
    expect(validateAcpEnv('A=1\n\nB=2')).toEqual({ ok: true, value: { A: '1', B: '2' } });
    expect(validateAcpHomeEnv('home')).toEqual({ ok: false, error: ACP_COPY.homeEnv });
    expect(validateAcpHomeEnv('MY_AGENT_HOME')).toEqual({ ok: true, value: 'MY_AGENT_HOME' });
    expect(acpMark('Probe')).toBe('Pr');
    // O is dropped (it reads as a zero), so two letters that are only O and one other fall back.
    expect(acpMark('OK')).toBe('Aa');
    expect(acpMark('I')).toBe('Aa');
  });

  it('says why Gemini, OpenCode and DeepSeek have no plan window, and why some agents are not updated', () => {
    for (const text of Object.values(ACP_USAGE)) {
      expect(text.length).toBeLessThan(300);
      expect(text).not.toMatch(/\bCLI\b|IDX-\d/);
    }
    expect(usageWhy('gemini-default')).toBe(ACP_USAGE.gemini);
    expect(usageWhy('opencode-config')).toBe(ACP_USAGE.opencode);
    expect(usageWhy('dsh-default')).toBe(ACP_USAGE.dsh);
    expect(usageWhy('acp')).toBe(ACP_USAGE.acp);
    expect(usageWhy('acp-home')).toBe(ACP_USAGE.acp);
    expect(usageWhy('kimi-default')).toBeUndefined();
    expect(usageWhy('claude-default')).toBeUndefined();
    expect(isolationOf('codex-home')).toMatch(/CODEX_HOME/);
    expect(isolationOf('dsh-default')).toBeUndefined();
    expect(ACP_UPDATE_MANUAL.map((m) => m.id)).toEqual(['cursor', 'kimi', 'antigravity', 'dsh']);
  });
});
