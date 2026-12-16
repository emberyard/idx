import { describe, expect, it } from 'vitest';
import { LABS, SMART_TITLES } from '../src/config.js';
import { LIMIT_CONTINUE } from '../src/config-limit-continue.js';
import { CONTROL_GROUPS, CONTROL_SETTINGS } from '../src/config-control.js';
import { CAPABILITIES, CAPABILITIES_REVISION, LAB_HOMES, labHome, labAlreadyDrawn, labStaysInLabs, unsetMeans, agentHeld, heldAgentLab, labHeld } from '../src/config-default-on.js';

const byId = (id: string) => CAPABILITIES.find((c) => c.id === id)!;

describe('working features are on when unset', () => {
  it('every live lab has a home; no agent is held since Codex ran for real (ticket 1383), and Codex has a visible switch', () => {
    for (const f of LABS.features) if (!f.retired) expect(f.id in LAB_HOMES, f.id).toBe(true);
    expect(LABS.features.filter((f) => !f.retired && labStaysInLabs(f.id)).map((f) => f.id)).toEqual([]);
    expect(agentHeld('codex')).toBe(false);
    expect(agentHeld('claude')).toBe(false);
    expect(labHeld('agents.codex')).toBe(false);
    expect(heldAgentLab('codex')).toBeNull();
    expect(heldAgentLab('grok')).toBeNull();
    // Codex's switch is on What IDX can do (On when unset) and on Accounts and agents, where its card is.
    const cap = CAPABILITIES.find((c) => c.control.kind === 'lab' && c.control.labId === 'agents.codex')!;
    expect(cap.defaultOn).toBe(true);
    expect(cap.group).toBe('agents');
    expect(labHome('agents.codex')).toBe('profiles');
    expect(LABS.features.find((f) => f.id === 'agents.codex')?.ships).toBe('on');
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
    expect(CONTROL_GROUPS.chats.default).toBe(true); // IDX-1646: any chat can run other chats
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
    for (const id of ['agents-talk', 'workers', 'past-chats', 'copy', 'try', 'schedule', 'search', 'toolbox', 'subagents', 'phone', 'codex', 'smart-titles', 'rules-extra', 'limit-continue', 'shortcut-hints', 'restart', 'run-chats']) expect(byId(id).defaultOn, id).toBe(true);
    for (const id of ['autonomous', 'away-approvals', 'daily', 'grok-claude', 'mac-apps', 'intel', 'lan', 'away-address', 'browser-chat', 'deepseek', 'archive']) expect(byId(id).defaultOn, id).toBe(false);
  });

  it('ticket 1383: the new rows switch the safe value, and the list is shown again once', () => {
    expect(Number(CAPABILITIES_REVISION)).toBeGreaterThanOrEqual(2); // ticket 1382 bumped it to 3
    expect(byId('smart-titles').control).toEqual({ kind: 'choice', key: 'smartTitles', on: 'claude', off: 'off' });
    expect(SMART_TITLES.defaultEngine).toBe('claude'); // IDX-1763: a light Claude model on the person's plan
    expect(byId('limit-continue').control).toEqual({ kind: 'choice', key: 'limitContinueMode', on: 'auto', off: 'ask' });
    expect(LIMIT_CONTINUE.defaultMode).toBe('auto');
    expect(CONTROL_SETTINGS.limitContinueMode?.default).toBe('auto');
    expect(byId('shortcut-hints').control).toEqual({ kind: 'pref', key: 'showShortcutHints' });
  });

  it('each line is one sentence of at most 80 characters', () => {
    const bad = CAPABILITIES.filter((c) => c.line.length > 80 || !c.line.endsWith('.')).map((c) => `${c.id} (${c.line.length}): ${c.line}`);
    expect(bad).toEqual([]);
  });
});
