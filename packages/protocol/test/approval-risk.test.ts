import { describe, expect, it } from 'vitest';
import { APPROVAL_LEVELS, APPROVAL_RISK, approvalRiskLine, STATUS_HINTS } from '../src/config.js';
import { Permission } from '../src/schemas/entities.js';

// IDX-585: the one table that styles a request by the host judge's level.
describe('APPROVAL_RISK', () => {
  it('has one row per judged level, and no other', () => {
    expect(Object.keys(APPROVAL_RISK).sort()).toEqual([...APPROVAL_LEVELS].sort());
  });
  it('each level has its own wording, icon, glyph and tone', () => {
    for (const key of ['label', 'hint', 'icon', 'glyph', 'tone'] as const) {
      const values = APPROVAL_LEVELS.map((l) => APPROVAL_RISK[l][key]);
      expect(new Set(values).size, key).toBe(APPROVAL_LEVELS.length);
    }
  });
  it('red (danger) belongs to serious alone', () => {
    expect(APPROVAL_LEVELS.filter((l) => APPROVAL_RISK[l].tone === 'danger')).toEqual(['serious']);
  });
  it('every glyph has a hover hint, and the level-less approval glyph is the caution one', () => {
    for (const l of APPROVAL_LEVELS) expect(Object.keys(STATUS_HINTS)).toContain(APPROVAL_RISK[l].glyph);
    expect(APPROVAL_RISK.caution.glyph).toBe('approval');
  });
  it('IDX-1163: the middle level reads "Medium risk" everywhere, as the phone does', () => {
    expect(APPROVAL_RISK.caution.label).toBe('Medium risk');
    expect(APPROVAL_RISK.caution.hint.startsWith('Medium risk')).toBe(true);
  });
  it('the reason line is "<label>: <why>"', () => {
    expect(approvalRiskLine('serious', 'Deletes the whole project folder')).toBe('High risk: Deletes the whole project folder');
  });
});

describe('Permission.risk on the wire', () => {
  const base = { id: 'p', sessionId: 's', tool: 'Bash', input: {}, ts: 1 };
  it('is optional and carries level + reason', () => {
    expect(Permission.parse(base).risk).toBeUndefined();
    expect(Permission.parse({ ...base, risk: { level: 'serious', reason: 'x' } }).risk).toEqual({ level: 'serious', reason: 'x' });
  });
  it('refuses an unknown level', () => {
    expect(() => Permission.parse({ ...base, risk: { level: 'scary', reason: 'x' } })).toThrow();
  });
});
