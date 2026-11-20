import { act, screen, waitFor, within } from '@testing-library/react';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { beforeEach, describe, expect, it } from 'vitest';
import { APPROVALS, SETTING_HOMES } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { SettingsView } from './SettingsView';

/**
 * IDX-1165 lane L2: the Trust page lays its rows out and groups them by severity; it never changes what a control does. Each control below is driven the way a person
 * drives it and must make exactly the call it made before the move, with the same value.
 */
const label = (k: string): string => (SETTING_HOMES[k] as { label: string }).label;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

function mount(initial: Record<string, unknown> = {}) {
  let stored: Record<string, unknown> = { sandboxCleanupDays: 0, ...initial };
  const sets: Array<Record<string, unknown>> = [];
  const resets: Array<unknown> = [];
  const client = createFakeHost({
    'settings.get': () => stored,
    'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; },
    'settings.reset': (p: { keys: string[] }) => { resets.push(p); for (const k of p.keys) delete stored[k]; return stored; },
    'trust.rules': () => ({ rules: [] }),
    'otherFiles.list': () => ({ entries: [] }),
  } as never);
  const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'permissions' } });
  return { ...r, sets, resets };
}
const row = (k: string): HTMLElement => document.querySelector(`[data-setting-key="${k}"]`) as HTMLElement;

beforeEach(() => usePrefs.setState({ ...DEFAULT_PREFS }));

describe('IDX-1165 Trust: layout only', () => {
  it('every Trust key is on the page once, in the order of the spec', async () => {
    mount();
    await settle();
    const keys = ['rememberModeChoice', 'approvalTimeoutSec', 'approvalAwayMinutes', 'approvalCautionWhenAway', 'approvalBypassHeld', 'shellMode', 'runShellEnabled', 'runShellConfirmAll', 'runShellOff', 'runShellCustom', 'quietFilesAskFirst'];
    for (const k of keys) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    const sections = [...document.querySelectorAll('[data-settings-section]')].map((s) => s.getAttribute('data-settings-section'));
    expect(sections).toEqual(['New chats start in', 'When I’m away', 'Run without asking', 'Shell commands', 'Always allowed', 'Files IDX changed', 'Agents on this Mac']);
    expect(document.querySelectorAll('[data-held-category]')).toHaveLength(11);
  });

  it('a fresh install shows the defaults: Last used, every Run without asking kind Tell me, wait for me, Never (IDX-1183), cautious off', async () => {
    mount();
    await settle();
    expect(within(row('rememberModeChoice')).getByRole('tab', { name: 'Last used' })).toHaveAttribute('aria-selected', 'true');
    for (const el of document.querySelectorAll('[data-held-category]')) expect(el.getAttribute('data-held-choice')).toBe('notify');
    expect(within(row('approvalTimeoutSec')).getByRole('button', { name: new RegExp(`${label('approvalTimeoutSec')}: Never`) })).toBeInTheDocument();
    expect(within(row('approvalAwayMinutes')).getByRole('button', { name: new RegExp(AWAY_ANSWER.copy.waitLabel) })).toBeInTheDocument();
    expect(within(row('approvalCautionWhenAway')).getByRole('switch')).not.toBeChecked();
    expect(document.querySelector('[data-changed-dot]')).toBeNull();
  });

  it('New chats start in: Ask first and Last used write the same prefs as before', async () => {
    const { user } = mount();
    await settle();
    await user.click(within(row('rememberModeChoice')).getByRole('tab', { name: 'Ask first' }));
    expect(usePrefs.getState()).toMatchObject({ rememberModeChoice: false, defaultMode: 'ask', alwaysBypass: false });
    await user.click(within(row('rememberModeChoice')).getByRole('tab', { name: 'Last used' }));
    expect(usePrefs.getState()).toMatchObject({ rememberModeChoice: true, alwaysBypass: false });
  });

  it('If I don’t answer: a choice writes {approvalTimeoutSec: n}; Never writes 0', async () => {
    const { user, sets } = mount();
    await settle();
    await user.click(within(row('approvalTimeoutSec')).getByRole('button', { name: new RegExp(`^${label('approvalTimeoutSec')}:`) }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Within 60 s' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalTimeoutSec: 60 }));
    await user.click(within(row('approvalTimeoutSec')).getByRole('button', { name: new RegExp(`^${label('approvalTimeoutSec')}:`) }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: APPROVALS.copy.never }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalTimeoutSec: 0 }));
  });

  it('Answer for me: a choice writes {approvalAwayMinutes: n}; Wait for me writes 0', async () => {
    const { user, sets } = mount();
    await settle();
    await user.click(within(row('approvalAwayMinutes')).getByRole('button', { name: new RegExp(`^${label('approvalAwayMinutes')}:`) }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: AWAY_ANSWER.copy.minutesText(5) }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalAwayMinutes: 5 }));
    await user.click(within(row('approvalAwayMinutes')).getByRole('button', { name: new RegExp(`^${label('approvalAwayMinutes')}:`) }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: AWAY_ANSWER.copy.waitLabel }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalAwayMinutes: AWAY_ANSWER.offMinutes }));
  });

  it('Allow cautious requests when I’m away writes {approvalCautionWhenAway}', async () => {
    const { user, sets } = mount();
    await settle();
    await user.click(within(row('approvalCautionWhenAway')).getByRole('switch'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalCautionWhenAway: true }));
  });

  it('Run without asking kinds: Hold and ask writes the same list; Reset all asks first and names the change', async () => {
    const { user, sets } = mount();
    await settle();
    const publish = document.querySelector('[data-held-category=publish]') as HTMLElement;
    await user.click(within(publish).getByRole('radio', { name: BYPASS_HELD.copy.holdChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['publish'] }));
    const n = sets.length;
    await user.click(screen.getByRole('button', { name: `${BYPASS_HELD.copy.section}: more` }));
    await user.click(await screen.findByRole('menuitem', { name: BYPASS_HELD.copy.resetAll }));
    expect(await screen.findByText(BYPASS_HELD.copy.resetAllBody(1))).toBeInTheDocument();
    expect(sets).toHaveLength(n); // nothing written until the confirm
    await user.click(screen.getByTestId('bypass-reset-all-confirm'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: [] }));
  });

  it('You said stop asking: Ask again drops one kind in one project; the reset asks first', async () => {
    const { user, sets } = mount({ approvalBypassAllowed: { p1: ['publish:vercel deploy', 'download:ollama pull'] } });
    await settle();
    const learned = document.querySelectorAll('[data-bypass-learned]');
    expect(learned).toHaveLength(2);
    await user.click(within(learned[0] as HTMLElement).getByRole('button', { name: BYPASS_HELD.copy.remove }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassAllowed: { p1: ['download:ollama pull'] } }));
    const n = sets.length;
    await user.click(screen.getByTestId('bypass-reset-stop-open'));
    await user.click(await screen.findByRole('menuitem', { name: BYPASS_HELD.copy.reset }));
    expect(await screen.findByText(BYPASS_HELD.copy.resetConfirm)).toBeInTheDocument();
    expect(sets).toHaveLength(n);
    await user.click(screen.getByTestId('bypass-reset-stop-confirm'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassAllowed: {} }));
  });

  it('Shell commands: ! in the message box writes {shellMode}; the Run rows write the same prefs', async () => {
    const { user, sets } = mount();
    await settle();
    await user.click(within(row('shellMode')).getByRole('switch'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ shellMode: false }));
    await user.click(within(row('runShellConfirmAll')).getByRole('switch'));
    expect(usePrefs.getState().runShellConfirmAll).toBe(true);
    await user.click(within(row('runShellEnabled')).getByRole('switch'));
    expect(usePrefs.getState().runShellEnabled).toBe(false);
  });

  it('Ask before skipping an agent’s trust question writes {quietFilesAskFirst} and has no reset icon', async () => {
    const { user, sets } = mount();
    await settle();
    await user.click(within(row('quietFilesAskFirst')).getByRole('switch'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ quietFilesAskFirst: true }));
    expect(row('quietFilesAskFirst').querySelector('[data-testid=setting-reset]')).toBeNull();
  });
});
