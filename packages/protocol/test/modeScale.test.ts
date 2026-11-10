import { describe, expect, it } from 'vitest';
import { MODE_BARS, MODE_MENU, MODE_RISK, PERMISSION_MODES, PHONE_REMOTE, modeTone, permissionModeInfo } from '../src/config.js';

/** Ticket 1171 (colour lane M): the permission modes sit on ONE exposure scale, and only the top step is red. Every surface reads it from here. */
describe('mode scale (ticket 1171)', () => {
  it('every mode has a step from 0 to 4; Bypass is the only step 4 and the only dangerous mode', () => {
    for (const m of PERMISSION_MODES) expect([0, 1, 2, 3, 4], m.id).toContain(m.step);
    expect(PERMISSION_MODES.filter((m) => m.step === 4).map((m) => m.id)).toEqual(['bypass']);
    expect(PERMISSION_MODES.filter((m) => m.dangerous).map((m) => m.id)).toEqual(['bypass']);
    expect(MODE_BARS).toBe(4);
  });
  it('the scale, safest to most dangerous: Plan 0, Ask first and Don\'t ask 1, Accept edits 2, Auto 3, Bypass 4', () => {
    const step = Object.fromEntries(PERMISSION_MODES.map((m) => [m.id, m.step]));
    expect(step).toEqual({ plan: 0, ask: 1, 'dont-ask': 1, 'accept-edits': 2, auto: 3, bypass: 4 });
  });
  it('icons: Auto is the half shield, Bypass the shield with an alert; no mode is a sparkle or a plain shield', () => {
    const icon = Object.fromEntries(PERMISSION_MODES.map((m) => [m.id, m.icon]));
    expect(icon).toEqual({ ask: 'shield-question', 'accept-edits': 'file-pen', auto: 'shield-half', 'dont-ask': 'shield-x', plan: 'list-checks', bypass: 'shield-alert' });
  });
  it('colour: only Bypass is danger; every other mode (and an unknown one) is ink; none is amber', () => {
    expect(PERMISSION_MODES.map((m) => [m.id, modeTone(m.id)])).toEqual(PERMISSION_MODES.map((m) => [m.id, m.id === 'bypass' ? 'danger' : 'ink']));
    expect(modeTone('something-new')).toBe('ink');
  });
  it('Auto says what it does in words, not "Caution"; the phone offers a subset of the same table', () => {
    expect(MODE_RISK.cautionTag).toBe('Approves on its own');
    expect(MODE_RISK.caution).toEqual(['auto']);
    for (const id of PHONE_REMOTE.modes) expect(permissionModeInfo(id).label.length).toBeGreaterThan(0);
    expect([...MODE_MENU.primary, ...MODE_MENU.extra].sort()).toEqual(PERMISSION_MODES.map((m) => m.id).sort());
  });
});
