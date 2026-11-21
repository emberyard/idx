import { describe, expect, it } from '@jest/globals';
import { PERMISSION_MODES, PHONE_REMOTE, permissionModeInfo } from '@idx/protocol/config';
import { modeChoices } from '../src/chat/modes';

describe('IDX-1113: the phone mode list', () => {
  it('lists every mode a phone may name, in the desktop order, with the desktop words', () => {
    const ids = modeChoices('claude').map((m) => m.id);
    expect(ids).toEqual(PERMISSION_MODES.map((m) => m.id).filter((id) => (PHONE_REMOTE.modes as readonly string[]).includes(id)));
    expect(modeChoices('claude').map((m) => m.label)).toEqual(['Ask first', 'Accept edits', 'Plan only', 'Run without asking']);
    for (const m of modeChoices('claude')) expect(m.label).toBe(permissionModeInfo(m.id).label);
  });

  it('Run without asking is listed, dimmed with the Mac reason while the Mac refuses it from a phone', () => {
    const bypass = modeChoices('claude').find((m) => m.id === 'bypass')!;
    expect(bypass.dangerous).toBe(true);
    if (PHONE_REMOTE.bypassFromPhone === 'mac-only') {
      expect(bypass.available).toBe(false);
      expect(bypass.reason).toBe(PHONE_REMOTE.copy.bypassOnMac);
    }
    expect(modeChoices('claude').filter((m) => m.id !== 'bypass').every((m) => m.available)).toBe(true);
  });

  it('a mode the agent lacks stays in the list, dimmed, with a reason', () => {
    const plan = modeChoices('dsh').find((m) => m.id === 'plan')!;
    expect(plan.available).toBe(false);
    expect(plan.reason).toMatch(/\S/);
  });

  it('the meaning is the agent-specific desktop line', () => {
    const gemini = modeChoices('gemini').find((m) => m.id === 'plan')!;
    expect(gemini.description).toMatch(/Gemini/);
  });
});
