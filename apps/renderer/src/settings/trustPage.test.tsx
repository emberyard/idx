import { act, screen, waitFor, within } from '@testing-library/react';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { SettingsView } from './SettingsView';

/**
 * IDX-1165 lane L2: the Trust page lays its rows out and groups them by severity; it never changes what a control does. Each control below is driven the way a person
 * drives it and must make exactly the call it made before the move, with the same value.
 */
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
type U = ReturnType<typeof mount>['user'];
/** Open a closed list row (ticket 1680) so its rows mount. */
const openList = async (user: U, name: 'away' | 'shell' | 'held') => { await user.click(document.querySelector(`[data-list-toggle="${name}"]`) as HTMLElement); await settle(); };
const openAdvanced = async (user: U) => { for (const t of document.querySelectorAll<HTMLElement>('[data-advanced-toggle][aria-expanded=false]')) await user.click(t); await settle(); };
const row = (k: string): HTMLElement => document.querySelector(`[data-setting-key="${k}"]`) as HTMLElement;

beforeEach(() => usePrefs.setState({ ...DEFAULT_PREFS }));

describe('IDX-1165 Trust: layout only', () => {
  it('every Trust key is on the page once, in the order of the spec', async () => {
    const { user } = mount();
    await settle();
    const once = (ks: string[]) => { for (const k of ks) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1); };
    once(['rememberModeChoice']);
    // One list opens at a time (ticket 1680): each list's keys are checked as it opens.
    await openList(user, 'away');
    once(['approvalAwayMinutes', 'approvalCautionWhenAway']);
    await openList(user, 'shell');
    once(['shellMode', 'runShellEnabled', 'runShellConfirmAll', 'runShellOff', 'runShellCustom']);
    await openList(user, 'held');
    once(['approvalBypassHeld']);
    expect(document.querySelectorAll('[data-held-category]')).toHaveLength(12); // IDX-1406: + Touch IDX’s own data
    await openAdvanced(user);
    once(['quietFilesAskFirst']);
    const sections = [...document.querySelectorAll('[data-settings-section]')].map((s) => s.getAttribute('data-settings-section'));
    expect(sections).toEqual(['New chats start in', 'When a chat runs without asking', 'Always allowed', 'Files IDX changed', 'Agents on this Mac', 'Advanced']);
  });

  it('a fresh install shows the defaults: Last used, every Run without asking kind Run and tell me, wait for me, Never (IDX-1183), cautious off', async () => {
    const { user } = mount();
    await settle();
    await openList(user, 'held');
    for (const el of document.querySelectorAll('[data-held-category]')) expect(el.getAttribute('data-held-choice')).toBe('notify');
    await openList(user, 'away');
    expect(within(row('rememberModeChoice')).getByRole('radio', { name: 'Last used' })).toHaveAttribute('aria-checked', 'true');
    expect(within(row('approvalTimeoutSec')).getByRole('button', { name: /Allow safe requests after: Never/ })).toBeInTheDocument();
    expect(within(row('approvalAwayMinutes')).getByRole('button', { name: /Answer questions for me: Wait/ })).toBeInTheDocument();
    expect(within(row('approvalCautionWhenAway')).getByRole('switch')).not.toBeChecked();
    expect(document.querySelector('[data-changed-dot]')).toBeNull();
  });

  it('New chats start in: Ask first and Last used write the same prefs as before', async () => {
    const { user } = mount();
    await settle();
    await user.click(within(row('rememberModeChoice')).getByRole('radio', { name: 'Ask first' }));
    expect(usePrefs.getState()).toMatchObject({ rememberModeChoice: false, defaultMode: 'ask', alwaysBypass: false });
    await user.click(within(row('rememberModeChoice')).getByRole('radio', { name: 'Last used' }));
    expect(usePrefs.getState()).toMatchObject({ rememberModeChoice: true, alwaysBypass: false });
  });

  it('an old safe-request timer stays visible as itself and never turns on answering questions and plans', async () => {
    const { user, sets } = mount({ approvalTimeoutSec: 60 });
    await settle();
    await openList(user, 'away');
    expect(within(row('approvalTimeoutSec')).getByRole('button', { name: /Allow safe requests after: Within 60 s/ })).toBeInTheDocument();
    expect(within(row('approvalAwayMinutes')).getByRole('button', { name: /Answer questions for me: Wait/ })).toBeInTheDocument();
    await user.click(within(row('approvalTimeoutSec')).getByRole('button', { name: /Allow safe requests after:/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Never' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalTimeoutSec: 0 }));
  });

  it('Answer questions for me: After 5 min writes only the minute wait; Wait writes 0 and never touches the seconds timer', async () => {
    const { user, sets } = mount();
    await settle();
    await openList(user, 'away');
    await user.click(within(row('approvalAwayMinutes')).getByRole('button', { name: /Answer questions for me:/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'After 5 min' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalAwayMinutes: 5 }));
    await user.click(within(row('approvalAwayMinutes')).getByRole('button', { name: /Answer questions for me:/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Wait' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalAwayMinutes: AWAY_ANSWER.offMinutes }));
    expect(sets.every((p) => !('approvalTimeoutSec' in p))).toBe(true);
  });

  it('Allow cautious requests when I’m away writes {approvalCautionWhenAway}', async () => {
    const { user, sets } = mount();
    await settle();
    await openList(user, 'away');
    await user.click(within(row('approvalCautionWhenAway')).getByRole('switch'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalCautionWhenAway: true }));
  });

  it('Run without asking kinds: Ask me first writes the same list; Reset all asks first and names the change', async () => {
    const { user, sets } = mount();
    await settle();
    await openList(user, 'held');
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
    await openList(user, 'held');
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
    await openList(user, 'shell');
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
    await openAdvanced(user);
    await user.click(within(row('quietFilesAskFirst')).getByRole('switch'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ quietFilesAskFirst: true }));
    expect(row('quietFilesAskFirst').querySelector('[data-testid=setting-reset]')).toBeNull();
  });
});
