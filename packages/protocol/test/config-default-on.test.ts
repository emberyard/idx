import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { CONTROL_GROUPS, CONTROL_SETTINGS } from '../src/config-control.js';
import { CAPABILITIES, LAB_HOMES, labAlreadyDrawn, labStaysInLabs, unsetMeans, agentHeld, heldAgentLab, labHeld } from '../src/config-default-on.js';

const byId = (id: string) => CAPABILITIES.find((c) => c.id === id)!;

describe('working features are on when unset', () => {
  it('every live lab has a home, and the unproven agent is held: no Labs row, one switch on What IDX can do (IDX-1327)', () => {
    for (const f of LABS.features) if (!f.retired) expect(f.id in LAB_HOMES, f.id).toBe(true);
    expect(LABS.features.filter((f) => !f.retired && labStaysInLabs(f.id)).map((f) => f.id)).toEqual([]);
    expect(agentHeld('codex')).toBe(true);
    expect(agentHeld('claude')).toBe(false);
    expect(labHeld('agents.codex')).toBe(true);
    expect(heldAgentLab('codex')).toBe('agents.codex');
    expect(heldAgentLab('grok')).toBeNull();
    // The held agent's switch still exists, ships off, and its "Show me" opens the page its card appears on.
    const cap = CAPABILITIES.find((c) => c.control.kind === 'lab' && c.control.labId === 'agents.codex')!;
    expect(cap.defaultOn).toBe(false);
    expect(cap.show).toEqual({ kind: 'settings', section: 'profiles' });
    expect(labAlreadyDrawn('settings.cli-bridge')).toBe(true);
  });

  it('a lab row and its catalogue line agree on the ship state', () => {
    for (const f of LABS.features) {
      if (f.retired) continue;
      const cap = CAPABILITIES.find((c) => c.control.kind === 'lab' && c.control.labId === f.id);
      expect(cap, f.id).toBeTruthy();
      expect(cap!.defaultOn, f.id).toBe(f.ships === 'on');
    }
  });

  it('a setting row uses the same default as the control table', () => {
    expect(CONTROL_GROUPS.read.default).toBe(true);
    expect(CONTROL_GROUPS.chatText.default).toBe(true);
    expect(CONTROL_GROUPS.settings.default).toBe(true);
    expect(CONTROL_GROUPS.memory.default).toBe(true);
    expect(CONTROL_GROUPS.orchestrate.default).toBe(true);
    expect(CONTROL_GROUPS.chats.default).toBe(false);
    expect(CONTROL_GROUPS.dangerous.default).toBe(false);
    for (const cap of CAPABILITIES) {
      if (cap.control.kind !== 'setting') continue;
      const row = CONTROL_SETTINGS[cap.control.key as keyof typeof CONTROL_SETTINGS];
      if (row && typeof row.default === 'boolean') expect(cap.defaultOn, cap.id).toBe(row.default);
    }
  });

  it('unset means the catalogue default, and a stored boolean wins', () => {
    expect(unsetMeans(undefined, true)).toBe(true);
    expect(unsetMeans(undefined, false)).toBe(false);
    expect(unsetMeans(null, true)).toBe(true);
    expect(unsetMeans(false, true)).toBe(false);
    expect(unsetMeans(true, false)).toBe(true);
  });

  it('the features a person could not find are on, and the costly ones stay off', () => {
    for (const id of ['agents-talk', 'workers', 'past-chats', 'copy', 'try', 'schedule', 'search', 'toolbox', 'subagents']) expect(byId(id).defaultOn, id).toBe(true);
    for (const id of ['run-chats', 'act', 'autonomous', 'away-approvals', 'restart', 'daily', 'grok-claude', 'mac-apps', 'intel', 'phone', 'away-address', 'browser-chat', 'codex', 'deepseek', 'archive']) expect(byId(id).defaultOn, id).toBe(false);
    // IDX-1335 (security review finding 2): plain home Wi-Fi for the phone is no longer offered at all.
    expect(CAPABILITIES.some((d) => d.id === 'lan')).toBe(false);
  });

  it('each line is one sentence of at most 80 characters', () => {
    const bad = CAPABILITIES.filter((c) => c.line.length > 80 || !c.line.endsWith('.')).map((c) => `${c.id} (${c.line.length}): ${c.line}`);
    expect(bad).toEqual([]);
  });
});
