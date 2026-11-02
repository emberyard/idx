import { describe, expect, it } from 'vitest';
import { ACCOUNT_CAPABILITIES, ACCOUNT_KINDS, ACCOUNT_KIND_INFO, CAPABILITY_IDS } from '../src/config.js';

/** IDX-278: the capability table is complete, honest about what it does not know, and agrees with the kind info. */
describe('ACCOUNT_CAPABILITIES', () => {
  it('has a row for every account kind and a cell for every capability, each with a source', () => {
    for (const kind of ACCOUNT_KINDS) {
      const row = ACCOUNT_CAPABILITIES[kind];
      expect(row, kind).toBeDefined();
      for (const id of CAPABILITY_IDS) {
        expect(row.capabilities[id].src, `${kind}.${id}`).toMatch(/^(S\d+|G\d+|code)$/);
      }
    }
  });

  it('a "no" always says why in one line; a "unknown" never carries a made-up reason', () => {
    for (const kind of ACCOUNT_KINDS) {
      for (const id of CAPABILITY_IDS) {
        const c = ACCOUNT_CAPABILITIES[kind].capabilities[id];
        if (c.state === 'no') expect(c.reason?.length ?? 0, `${kind}.${id}`).toBeGreaterThan(5);
        if (c.state === 'unknown') expect(c.reason, `${kind}.${id}`).toBeUndefined();
        if (c.reason) expect(c.reason).not.toContain('\n');
      }
    }
  });

  it('matches the design page per Claude kind', () => {
    const cap = (k: (typeof ACCOUNT_KINDS)[number], id: (typeof CAPABILITY_IDS)[number]) => ACCOUNT_CAPABILITIES[k].capabilities[id].state;
    expect(CAPABILITY_IDS.map((id) => cap('claude-subscription', id))).toEqual(['yes', 'yes', 'yes', 'yes', 'yes']);
    expect(cap('claude-api-key', 'phoneAccess')).toBe('no');
    expect(cap('claude-api-key', 'connectors')).toBe('no');
    expect(cap('claude-api-key', 'webSearch')).toBe('yes');
    expect(cap('claude-bedrock', 'webSearch')).toBe('no');
    expect(cap('claude-bedrock', 'fastMode')).toBe('no');
    expect(cap('claude-vertex', 'webSearch')).toBe('yes');
    expect(CAPABILITY_IDS.map((id) => cap('claude-custom', id))).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    expect(CAPABILITY_IDS.map((id) => cap('claude-default', id))).toEqual(['needs-check', 'needs-check', 'needs-check', 'needs-check', 'needs-check']);
  });

  it('Gemini accounts have none of the Claude Code features', () => {
    for (const kind of ACCOUNT_KINDS.filter((k) => ACCOUNT_KIND_INFO[k].provider === 'gemini')) {
      expect(CAPABILITY_IDS.every((id) => ACCOUNT_CAPABILITIES[kind].capabilities[id].state === 'no'), kind).toBe(true);
      const style = kind.startsWith('antigravity') ? 'plan-windows' : 'none';
      expect(ACCOUNT_CAPABILITIES[kind].usageStyle).toBe(style);
    }
  });

  it('usage style and billing follow the kind: metered kinds show tokens and cost, flat plans show plan windows', () => {
    for (const kind of ACCOUNT_KINDS) {
      const row = ACCOUNT_CAPABILITIES[kind];
      if (ACCOUNT_KIND_INFO[kind].provider !== 'claude') continue;
      if (ACCOUNT_KIND_INFO[kind].metered && kind !== 'claude-custom') {
        expect(row.billing, kind).toBe('per-token');
        expect(row.usageStyle, kind).toBe('tokens-cost');
      }
    }
    expect(ACCOUNT_CAPABILITIES['claude-subscription']).toMatchObject({ billing: 'flat', usageStyle: 'plan-windows' });
    expect(ACCOUNT_CAPABILITIES['claude-custom'].billing).toBe('varies'); // Local (free) or a paid gateway: the account says
  });
});
