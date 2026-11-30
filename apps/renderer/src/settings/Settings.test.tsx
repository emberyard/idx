import { resetRestartSheet, sheetState } from '../shell/restartSheetState';
import { CHAT_WIDTH, DANGER_DIALOGS, DATA_PAGE } from '#config';
import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SettingsShell } from './SettingsView';

// ticket 1259: the whole Settings dialog (header with the way back, page list, page).
const ui = <SettingsShell />;
const openAdvanced = async (user: { click: (el: Element) => Promise<void> }, id = 'general') => {
  const toggle = document.querySelector(`[data-advanced-toggle="${id}"]`);
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
};

describe('Settings', () => {
  it('IDX-1156: a settings page exposes exactly one level-1 heading, its title', () => {
    renderWithIdx(ui, { state: { view: 'settings' } });
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]).toHaveTextContent('Chats');
  });
  it('navigates sections and goes back', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getByRole('heading', { name: 'Chats' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument();
    // ticket 1327: the shortcut list is one row, closed at rest; it opens in place.
    expect(screen.queryByText('⌘K')).not.toBeInTheDocument();
    expect(screen.getByTestId('shortcut-list-toggle')).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByTestId('shortcut-list-toggle'));
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to chats' }));
    expect(store.getState().view).toBe('chat');
  });
  it('ticket 1327: Diagnostics is one closed row under About and updates; a click or a link to it opens it in place', async () => {
    const { user, unmount } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    const toggle = () => document.querySelector('[data-also-toggle="diagnostics"]') as HTMLElement;
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveTextContent('Diagnostics');
    expect(document.querySelector('[data-settings-section="Health"]')).toBeNull();
    expect(document.querySelector('[data-settings-section="Version and updates"]')).not.toBeNull();
    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('[data-settings-section="Health"]')).not.toBeNull();
    unmount();
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'diagnostics' } });
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });
  it('IDX-498: Shortcuts lists the muted hints and "Remind me again" undoes one', async () => {
    const { useLearn } = await import('../keys/learnStore');
    const { EMPTY_LEARN } = await import('../keys/hintEngine');
    useLearn.setState({ state: { ...EMPTY_LEARN, muted: { 'sidebar.toggle': true } } });
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    const list = screen.getByTestId('muted-hints');
    expect(list).toHaveTextContent('Toggle sidebar');
    await user.click(within(list).getByRole('button', { name: 'Remind me again' }));
    expect(useLearn.getState().state.muted).toEqual({});
    expect(screen.getByTestId('muted-none')).toBeInTheDocument();
    useLearn.setState({ state: EMPTY_LEARN });
  });
  it('Shortcuts lists every row of the shared table, grouped: app, composer, permission cards, ⌘K', async () => {
    const { SHORTCUTS } = await import('#config');
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByTestId('shortcut-list-toggle'));
    for (const g of ['Everywhere', 'Composer', 'Permission cards', 'In the ⌘K palette']) expect(screen.getByRole('heading', { name: g })).toBeInTheDocument();
    for (const s of SHORTCUTS) expect(screen.getByRole('group', { name: s.label })).toBeInTheDocument();
    for (const l of ['Redirect: stop the reply, even a running tool, and send', 'New line', 'Previous / next prompt', 'Allow once', 'Stop the running reply']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stop the running reply' })).toHaveTextContent('⌘.');
    expect(screen.getByRole('group', { name: 'Close the open layer. With none open, send queued messages together. With nothing queued, stop the reply only if "Stop with a single Esc" is on' })).toHaveTextContent('Esc');
  });
  it('IDX-293: New chats open as offers Chat, Terminal and Same as last time (default); a pick is stored as chosen', async () => {
    usePrefs.getState().update({ chatSurface: 'last', chatSurfaceChosen: false });
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'New chats open as: Same as last time' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((t) => t.textContent)).toEqual(['Chat', 'Terminal', 'Same as last time']);
    expect(screen.getByRole('menuitemcheckbox', { name: 'Same as last time' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Terminal' }));
    expect(usePrefs.getState()).toMatchObject({ chatSurface: 'terminal', chatSurfaceChosen: true });
    expect(document.querySelector('[data-setting-key="chatSurface"] [data-changed-dot]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset to default: New chats open as' }));
    expect(usePrefs.getState()).toMatchObject({ chatSurface: 'last', chatSurfaceChosen: false });
  });
  it('IDX-1247: the editor setting starts at System default with the installed editors after it; only a pick sets an editor', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['cursor', 'vscode', 'zed']);
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    await user.click(await screen.findByRole('button', { name: 'Editor for “Open in editor”: System default' }));
    expect(screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent)).toEqual(['System default', 'Cursor', 'VS Code', 'Zed']);
    expect(usePrefs.getState().editor).toBeNull();
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Zed/ }));
    expect(usePrefs.getState().editor).toBe('zed');
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').editor).toBe('zed');
    expect(screen.getByRole('button', { name: 'Editor for “Open in editor”: Zed' })).toBeInTheDocument();
  });
  it('general prefs persist', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByRole('button', { name: `${CHAT_WIDTH.copy.section}: Auto` }));
    expect(screen.getAllByRole('menuitemcheckbox').map((t) => t.textContent)).toEqual(['Auto', 'Standard', 'Wide', 'Full']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Wide' }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
  });
  it('IDX-786 S1: new chats start in one control, with no second mode switch or dropdown', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Trust and permissions' }));
    expect(screen.queryByRole('switch', { name: 'Start new chats in the mode I used last' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Default permission mode/ })).toBeNull();
    const group = screen.getByRole('tablist', { name: 'Trust level' });
    expect(within(group).getByRole('tab', { name: 'Last used' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(group).getByRole('tab', { name: 'Ask first' }));
    expect(usePrefs.getState()).toMatchObject({ rememberModeChoice: false, defaultMode: 'ask', alwaysBypass: false });
    await user.click(within(group).getByRole('tab', { name: 'Run without asking' }));
    expect(usePrefs.getState().alwaysBypass).toBe(false);
    await user.click(screen.getByRole('button', { name: DANGER_DIALOGS.bypass.confirm }));
    expect(usePrefs.getState().alwaysBypass).toBe(true);
    expect(within(group).getByRole('tab', { name: 'Run without asking' })).toHaveAttribute('aria-selected', 'true');
  });
  it('sandbox cleanup (IDX-191): Never is the default and says so; a number is a choice from the list, a saved custom one stays listed', async () => {
    let days = 0;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: days }), 'settings.set': (p) => { days = p.sandboxCleanupDays ?? days; return { sandboxCleanupDays: days }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'data' } });
    void user;
    expect(screen.getByText('Archive idle sandboxes after')).toBeInTheDocument();
    expect(screen.getByText(DATA_PAGE.copy.sandboxHelp)).toBeInTheDocument();
    const trigger = await screen.findByRole('button', { name: 'Archive idle sandboxes after: Never' });
    await user.click(trigger);
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => i.textContent?.trim())[0]).toBe('Never');
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemcheckbox', { name: '30 days' }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ sandboxCleanupDays: 30 });
    await screen.findByRole('button', { name: 'Archive idle sandboxes after: 30 days' });
  });
  it('tidy up empty chats: on when unset, and an explicit off is saved', async () => {
    let on: boolean | undefined;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, ...(on === undefined ? {} : { tidyEmptyChats: on }) }), 'settings.set': (p) => { on = p.tidyEmptyChats ?? on; return { sandboxCleanupDays: 0, ...(on === undefined ? {} : { tidyEmptyChats: on }) }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'data' } });
    const box = await screen.findByRole('switch', { name: 'Archive empty chats' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ tidyEmptyChats: false });
    await waitFor(() => expect(box).not.toBeChecked());
  });
  it('carry on after a restart (ticket 1382): on by default with one honest line; turning it off stores an explicit Off; per project stays in the project menu', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', projects: { p1: makeProject({ id: 'p1', name: 'Alpha' }) } } });
    const box = await screen.findByRole('switch', { name: 'Carry on working chats after a restart' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    expect(screen.getAllByText('Chats that were working carry on by themselves. Chats waiting for you ask again.').length).toBeGreaterThan(0);
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ autoContinueInterrupted: false });
    expect(screen.queryByTestId('auto-continue-projects')).toBeNull();
  });
  it('sub-agent progress lines (IDX-342): on by default, says the cost in plain words, can be turned off', async () => {
    let on: boolean | undefined;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, ...(on === undefined ? {} : { agentProgressSummaries: on }) }), 'settings.set': (p) => { on = p.agentProgressSummaries ?? on; return { sandboxCleanupDays: 0, ...(on === undefined ? {} : { agentProgressSummaries: on }) }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    await openAdvanced(user);
    const box = await screen.findByRole('switch', { name: 'Sub-agent progress lines' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    await user.click(within(box.closest('[data-settings-row]') as HTMLElement).getByRole('button', { name: 'More' }));
    expect(screen.getByText(/about one cheap cached call every 30 seconds/)).toBeInTheDocument();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ agentProgressSummaries: false });
    await waitFor(() => expect(box).not.toBeChecked());
  });
  it('appearance radio sets the theme', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    const theme = screen.getByRole('radiogroup', { name: 'Theme' });
    await user.click(within(theme).getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(within(theme).getByRole('radio', { name: 'Light' })).toBeChecked();
  });
  it('accounts (ticket 68): built-ins and added accounts by agent, metered badge, status from safe checks, Sign in only where an agent login exists', async () => {
    const client = createFakeHost({
      'profile.list': () => [
        makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default', env: { API_KEY_21ST: '••••' } }),
        makeProfile({ id: 'b1', label: 'Bedrock', kind: 'claude-bedrock', metered: true, config: { awsProfile: 'work' } }),
        makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
      ],
      'account.status': (p) => (p.id === 'b1'
        ? { id: 'b1', state: 'configured', detail: 'Bedrock · profile work', checkedAt: 1 }
        : { id: p.id, state: 'signed-in', detail: 'Claude Max', checkedAt: 1 }),
    });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    expect(await screen.findByRole('heading', { name: 'Agents and accounts' })).toBeInTheDocument();
    const bedrock = await screen.findByText('Bedrock', { selector: '[data-testid="account-name"]' }); // the at-a-glance strip names it too
    const row = bedrock.closest('[data-account]') as HTMLElement;
    expect(within(row).getByText('Metered')).toBeInTheDocument();
    // ticket 82: "Bedrock" is already on the line above, so the status line does not repeat it.
    expect(await within(row).findByText(/Configured · profile work/)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Sign in/ })).toBeNull(); // metered: no CLI login, details only
    // ticket 78 (v0.1.8 review): a signed-in account no longer offers "Sign in"; its menu has Switch account / Sign out.
    // ticket 1165: the row's ⋯ menu holds those; its first items are Switch account / Sign out for a signed-in account.
    const personalMenu = await screen.findByRole('button', { name: 'Personal: more' });
    expect(screen.queryByRole('button', { name: 'Sign in Personal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Gemini: more' })).toBeInTheDocument();
    await user.click(personalMenu);
    expect(await screen.findByRole('menuitem', { name: /Switch account/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeInTheDocument();
    expect(client.calls.filter((c) => c.method === 'account.status').map((c) => (c.params as { id: string }).id).sort()).toEqual(['b1', 'gemini', 'personal']);
  });
  it('about shows versions and drives updates', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    expect(await screen.findByText('0.1.0-test')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(pm().update.check).toHaveBeenCalled();
    act(() => push({ state: 'ready', version: '0.2.0' }));
    await user.click(screen.getByRole('button', { name: 'Restart to update' }));
    // IDX-1558: the click opens the in-app sheet (mounted once per window by the app shell), which asks the host and installs.
    expect(sheetState().stage).toBe('checking');
    expect(pm().update.install).not.toHaveBeenCalled();
    resetRestartSheet();
  });
  it('about gives visible feedback in every update state, and Check stays available when an update is ready (IDX-226)', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    await screen.findByText('0.1.0-test');
    act(() => push({ state: 'checking' }));
    expect(screen.getAllByText('Checking for updates…')).toHaveLength(2); // the sentence and the disabled button
    expect(screen.getByRole('button', { name: 'Checking for updates…' })).toBeDisabled();
    act(() => push({ state: 'none', version: '0.1.22', checkedAt: Date.now() }));
    expect(screen.getByText(/You're up to date \(version 0\.1\.22\), checked/)).toBeInTheDocument();
    act(() => push({ state: 'downloading', version: '0.1.24', percent: 41 }));
    expect(screen.getByText('Downloading 0.1.24 · 41%')).toBeInTheDocument();
    // IDX-395: a failed check is a quiet, dismissible note (muted, not red) with Retry
    act(() => push({ state: 'error', message: 'Offline', failedAt: 1 }));
    const note = screen.getByTestId('update-check-note');
    expect(note).toHaveTextContent("Couldn't check for updates just now. Retrying in the background.");
    expect(note.className).not.toMatch(/destructive|error/);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(pm().update.check).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('update-check-note')).toBeNull();
    act(() => push({ state: 'error', message: 'Offline', failedAt: 1 })); // same failure: stays hidden
    expect(screen.queryByTestId('update-check-note')).toBeNull();
    act(() => push({ state: 'error', message: 'Offline', failedAt: 2 })); // the next failure: back
    expect(screen.getByTestId('update-check-note')).toBeInTheDocument();
    act(() => push({ state: 'ready', version: '0.1.23' }));
    vi.mocked(pm().update.check).mockClear();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(pm().update.check).toHaveBeenCalledOnce();
    act(() => push({ state: 'ready', version: '0.1.23', skipped: true }));
    expect(screen.getByText(/you skipped it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restart to update' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip this version' })).toBeNull();
  });
});
