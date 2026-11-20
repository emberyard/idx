import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_WIDTH, SETTINGS_RESET } from '#config';
import { EMPTY_LEARN } from '../keys/hintEngine';
import { useLearn } from '../keys/learnStore';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useTheme } from '../theme/theme';
import { DEFAULT_RESET_VALUES, hasReset, pendingResets, type ResetValues } from './resetModel';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;
/** The page's \u22EF menu, then Reset this page\u2026. */
const openReset = async (user: { click: (el: Element) => Promise<void> }) => {
  await user.click(await screen.findByTestId('settings-reset'));
  await user.click(screen.getByRole('menuitem', { name: 'Reset this page\u2026' }));
};
const values = (over: Record<string, unknown> = {}): ResetValues => ({ ...DEFAULT_RESET_VALUES, ...over });

afterEach(() => {
  act(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); useTheme.getState().setPreference('system'); useLearn.setState({ state: EMPTY_LEARN }); });
});

describe('IDX-589: the Reset model', () => {
  it('lists nothing while every value is the default, and only the entries that differ otherwise', () => {
    for (const section of Object.keys(SETTINGS_RESET.sections)) expect(pendingResets(section, values())).toEqual([]);
    const changes = pendingResets('appearance', values({ chatWidth: 'wide', detailLevel: 'everything', chatColumns: false }));
    expect(changes.map((c) => c.label)).toEqual([CHAT_WIDTH.copy.section, expect.any(String), 'Chat columns']);
    expect(changes[0]).toMatchObject({ from: CHAT_WIDTH.labels.wide, to: CHAT_WIDTH.labels[CHAT_WIDTH.default] });
    expect(changes[2]).toMatchObject({ from: 'Off', to: 'On' });
  });
  it('ticket 940: Show long answers in full is on by default; turning it off is offered back by Reset (Appearance). The retired token-line switch has no entry (IDX-1165)', () => {
    expect(pendingResets('appearance', values({ showLongAnswersInFull: false })).map((c) => c.keys)).toEqual([['showLongAnswersInFull']]);
    expect(pendingResets('appearance', values({ showLongAnswersInFull: false }))[0]).toMatchObject({ from: 'Off', to: 'On' });
    expect(pendingResets('general', values({ showTurnUsage: true }))).toEqual([]);
  });
  it('"also restore" keys never make an entry differ alone; Trust rows (shell commands) are not in any page Reset (IDX-1165)', () => {
    expect(pendingResets('general', values({ chatSurfaceChosen: true }))).toEqual([]);
    expect(pendingResets('general', values({ chatSurface: 'terminal', chatSurfaceChosen: true }))[0]).toMatchObject({ alsoRestore: ['chatSurfaceChosen'] });
    for (const section of Object.keys(SETTINGS_RESET.sections)) expect(pendingResets(section, values({ runShellCustom: ['rm'] }))).toEqual([]);
    expect(SETTINGS_RESET.sections.permissions!.flatMap((e) => e.keys)).toEqual(['rememberModeChoice', 'defaultMode', 'alwaysBypass']);
  });
  it('the defaults come from DEFAULT_PREFS, the theme is System and no hint is muted', () => {
    expect(DEFAULT_RESET_VALUES).toMatchObject({ ...DEFAULT_PREFS, theme: 'system', mutedShortcuts: [] });
    expect(pendingResets('appearance', values({ theme: 'dark', displaySize: 'large' })).map((c) => c.label)).toContain('Colour scheme');
    expect(pendingResets('shortcuts', values({ mutedShortcuts: ['sidebar.toggle'] }))[0]).toMatchObject({ from: '1 muted', to: SETTINGS_RESET.copy.kept ? 'None muted' : '' });
  });
  it('no entry names a key the exclusions protect, and the sections without a Reset say why', () => {
    const keys = Object.values(SETTINGS_RESET.sections).flat().flatMap((e) => [...e.keys, ...(e.alsoRestore ?? [])]);
    for (const k of SETTINGS_RESET.excluded.prefs) expect(keys).not.toContain(k);
    for (const k of keys) expect(k === 'theme' || k === 'mutedShortcuts' || Object.hasOwn(DEFAULT_PREFS, k)).toBe(true);
    for (const s of ['profiles', 'connections', 'rules', 'data', 'diagnostics', 'about']) {
      expect(hasReset(s)).toBe(false);
      expect(SETTINGS_RESET.excluded.sections[s]).toBeTruthy();
    }
  });
});

describe('IDX-589: Reset in Settings', () => {
  it('has no button while the page is at its defaults', () => {
    renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.queryByTestId('settings-reset')).toBeNull();
  });
  it('appears once something differs, lists what goes back to what, and restores exactly the defaults', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    act(() => usePrefs.getState().update({ chatWidth: 'wide', chatColumns: false }));
    await openReset(user);
    const list = within(screen.getByTestId('settings-reset-list'));
    expect(list.getByText(CHAT_WIDTH.copy.section).parentElement).toHaveTextContent(`${CHAT_WIDTH.labels.wide} → ${CHAT_WIDTH.labels[CHAT_WIDTH.default]}`);
    expect(list.getByText('Chat columns').parentElement).toHaveTextContent('Off → On');
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(usePrefs.getState().chatWidth).toBe('wide'); // nothing changes until confirmed
    await openReset(user);
    await user.click(screen.getByTestId('settings-reset-confirm'));
    expect(usePrefs.getState()).toMatchObject({ chatWidth: DEFAULT_PREFS.chatWidth, chatColumns: DEFAULT_PREFS.chatColumns });
    expect(screen.queryByTestId('settings-reset')).toBeNull();
  });
  it('leaves trust levels, accounts, per-project and per-window choices and other sections untouched', async () => {
    const kept = {
      trustByProject: { p1: 'careful' as const }, bypassConfirmed: { p1: true as const }, modeByProject: { p1: 'plan' as const }, defaultProfileId: 'work',
      profileByProject: { p1: 'work' }, defaultAccountByProject: { p1: 'work' }, geminiSignIn: { g: 'agy' as const }, chatWidthByProject: { p1: 'wide' as const },
      chatWidthByWindow: { w1: 'full' as const }, linkSites: { 'example.com': 'browser' as const }, accentByProject: { p1: 2 },
    };
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    act(() => usePrefs.getState().update({ ...kept, chatWidth: 'wide', detailLevel: 'everything', displaySize: 'large', rememberModeChoice: false, newChatCli: 'gemini' }));
    await openReset(user);
    await user.click(screen.getByTestId('settings-reset-confirm'));
    const after = usePrefs.getState();
    expect(after).toMatchObject({ ...kept, chatWidth: DEFAULT_PREFS.chatWidth, detailLevel: DEFAULT_PREFS.detailLevel });
    expect(after.displaySize).toBe(DEFAULT_PREFS.displaySize); // Size is part of Appearance
    expect(after.newChatCli).toBe('gemini'); // General is another section
    expect(after.rememberModeChoice).toBe(false); // Trust & permissions is another section
  });
  it('Appearance resets the colour scheme and Display size; Shortcuts un-mutes the hints', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    act(() => { useTheme.getState().setPreference('dark'); usePrefs.getState().update({ displaySize: 'large', displaySizeByWindow: { w1: 'compact' } }); });
    await openReset(user);
    await user.click(screen.getByTestId('settings-reset-confirm'));
    expect(useTheme.getState().preference).toBe('system');
    expect(usePrefs.getState()).toMatchObject({ displaySize: DEFAULT_PREFS.displaySize, displaySizeByWindow: {} });
    await user.click(screen.getByRole('button', { name: 'Keyboard' }));
    expect(screen.queryByTestId('settings-reset')).toBeNull();
    act(() => useLearn.setState({ state: { ...EMPTY_LEARN, muted: { 'sidebar.toggle': true } } }));
    await openReset(user);
    await user.click(screen.getByTestId('settings-reset-confirm'));
    expect(useLearn.getState().state.muted).toEqual({});
  });
  it('Accounts, Data, Diagnostics and About have no Reset even when other sections differ', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    act(() => usePrefs.getState().update({ chatWidth: 'wide' }));
    await user.click(screen.getByRole('button', { name: 'Accounts & agents' }));
    expect(screen.queryByTestId('settings-reset')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    expect(screen.queryByTestId('settings-reset')).toBeNull();
    await user.click(screen.getByTestId('settings-nav-advanced'));
    await user.click(screen.getByTestId('settings-nav-about'));
    expect(screen.queryByTestId('settings-reset')).toBeNull();
    await user.click(screen.getByTestId('settings-nav-diagnostics'));
    expect(screen.queryByTestId('settings-reset')).toBeNull();
  });
});
