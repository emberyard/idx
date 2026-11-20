import { CONTROL_SETTINGS } from '@idx/protocol/config-control';
import { describe, expect, it } from 'vitest';
import { QUIET_FILES } from '#config';
import { DEFAULT_PREFS } from '../theme/prefs';

/**
 * IDX-1165 (wave 4, sections 8 and 9): moving a Trust, Bypass or permission control between pages must never change a default. This is the snapshot the wave's
 * lanes are held to: the trust subset of DEFAULT_PREFS and the host defaults in config-control.ts, as the spec lists them. A change here is a decision, not a refactor.
 */
describe('IDX-1165: defaults that must not change', () => {
  it('New chats start in: Last used, accept-edits, no Bypass; per-project trust and mode maps start empty', () => {
    expect(DEFAULT_PREFS).toMatchObject({
      rememberModeChoice: true, defaultMode: 'accept-edits', alwaysBypass: false, alwaysBypassIntroduced: false,
      trustByProject: {}, modeByProject: {}, bypassConfirmed: {},
      runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [],
    });
  });
  it('host defaults: approvals, Bypass held list, quiet files, Mac apps, shell mode', () => {
    const d = (k: string) => CONTROL_SETTINGS[k]!.default;
    expect(d('approvalTimeoutSec')).toBeNull(); // unset = Never (IDX-1183)
    expect(d('approvalAwayMinutes')).toBe(0); // 0 = wait for me
    expect(d('approvalCautionWhenAway')).toBe(false);
    expect(d('approvalBypassHeld')).toEqual([]); // every kind: Run and tell me
    expect(d('approvalBypassAllowed')).toBeNull(); // {} = nothing learned
    expect(d('approvalAlwaysAsk')).toEqual([]);
    expect(d('autonomousStart')).toBe(false);
    expect(d('quietFilesAskFirst')).toBe(QUIET_FILES.askFirstDefault);
    expect(d('quietFilesAskFirst')).toBe(false);
    expect(d('agentsControlMacApps')).toBe(false);
    expect(d('shellMode')).toBe(true);
  });
  it('host defaults: the CLI server switches, memory and phone', () => {
    const d = (k: string) => CONTROL_SETTINGS[k]!.default;
    expect([d('mcpReadTools'), d('mcpReadChats'), d('mcpWriteSettings'), d('mcpControlChats'), d('mcpDangerous')]).toEqual([true, false, false, false, false]);
    expect([d('projectMemory'), d('recallTools')]).toEqual([true, true]);
    expect(d('phoneAccessDefault')).toBe('off');
  });
});
