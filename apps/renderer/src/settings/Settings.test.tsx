import { DANGER_DIALOGS, TURN_USAGE } from '#config';
import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const ui = <><SettingsNav /><SettingsView /></>;

describe('Settings', () => {
  it('navigates sections and goes back', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to chats' }));
    expect(store.getState().view).toBe('chat');
  });
  it('IDX-498: Shortcuts lists the muted hints and "Remind me again" undoes one', async () => {
    const { useLearn } = await import('../keys/learnStore');
    const { EMPTY_LEARN } = await import('../keys/hintEngine');
    useLearn.setState({ state: { ...EMPTY_LEARN, muted: { 'sidebar.toggle': true } } });
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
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
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    for (const g of ['Everywhere', 'Composer', 'Permission cards', 'In the ⌘K palette']) expect(screen.getByRole('heading', { name: g })).toBeInTheDocument();
    for (const s of SHORTCUTS) expect(screen.getByRole('group', { name: s.label })).toBeInTheDocument();
    for (const l of ['Redirect: stop the turn, even a running tool, and send', 'New line', 'Previous / next prompt', 'Allow once', 'Stop the running turn']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stop the running turn' })).toHaveTextContent('⌘.');
    expect(screen.getByRole('group', { name: 'Send queued messages now, or ask to stop the running turn (↵ stops, Esc keeps going)' })).toHaveTextContent('Esc');
    // Compact rows (one line each, ~36px) instead of the 78px settings card rows.
    const row = screen.getByRole('group', { name: 'Stop the running turn' }).parentElement!;
    expect(row).toHaveClass('min-h-row-slim');
    expect(row).not.toHaveClass('min-h-session-card');
  });
  it('IDX-293: Open new chats as offers Chat, Terminal and Same as last time (default); a pick is stored as chosen', async () => {
    usePrefs.getState().update({ chatSurface: 'last', chatSurfaceChosen: false });
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    const tabs = screen.getByRole('tablist', { name: 'Open new chats as' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Chat', 'Terminal', 'Same as last time']);
    expect(within(tabs).getByRole('tab', { name: 'Same as last time' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/opens a new chat the way you used that project last, Chat or Terminal/)).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: 'Terminal' }));
    expect(usePrefs.getState()).toMatchObject({ chatSurface: 'terminal', chatSurfaceChosen: true });
    usePrefs.getState().update({ chatSurface: 'last', chatSurfaceChosen: false });
  });
  it('Open files in lists the installed editors plus System default; the first installed is the default (audit D4)', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['vscode', 'zed', 'xcode']);
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(await screen.findByRole('button', { name: 'Open files in: VS Code' }));
    expect(screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent)).toEqual(['VS Code', 'Zed', 'Xcode', 'System default']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Zed/ }));
    expect(usePrefs.getState().editor).toBe('zed');
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').editor).toBe('zed');
    expect(screen.getByRole('button', { name: 'Open files in: Zed' })).toBeInTheDocument();
  });
  it('general prefs persist', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getAllByRole('tab', { name: /^(Auto|Narrow|Medium|Wide|Full)$/ }).map((t) => t.textContent)).toEqual(['Auto', 'Narrow', 'Medium', 'Wide', 'Full']);
    await user.click(screen.getByRole('tab', { name: 'Wide' }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
  });
  it('the session header can be hidden', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(usePrefs.getState().sessionHeader).toBe(true);
    await user.click(screen.getByRole('switch', { name: 'Chat header' }));
    expect(usePrefs.getState().sessionHeader).toBe(false);
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').sessionHeader).toBe(false);
  });
  it('ticket 632: the token line under answers is Off by default; On shows a per-row Reset that puts it back', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(usePrefs.getState().showTurnUsage).toBe(false);
    const group = screen.getByRole('tablist', { name: TURN_USAGE.setting.label });
    expect(within(group).getByRole('tab', { name: 'Off', selected: true })).toBeInTheDocument();
    await user.click(within(group).getByRole('tab', { name: 'On' }));
    expect(usePrefs.getState().showTurnUsage).toBe(true);
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').showTurnUsage).toBe(true);
    const rowOf = () => screen.getByRole('tablist', { name: TURN_USAGE.setting.label }).parentElement as HTMLElement;
    await user.click(within(rowOf()).getByRole('button', { name: TURN_USAGE.setting.reset }));
    expect(usePrefs.getState().showTurnUsage).toBe(false);
    expect(within(rowOf()).queryByRole('button', { name: TURN_USAGE.setting.reset })).toBeNull();
  });
  it('default permission mode offers every mode; Bypass confirms first', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Trust & permissions' }));
    await user.click(screen.getByRole('button', { name: 'Default permission mode: Accept edits' }));
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(6);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Ask first/ }));
    expect(usePrefs.getState().defaultMode).toBe('ask');
    await user.click(screen.getByRole('button', { name: 'Default permission mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    expect(usePrefs.getState().defaultMode).toBe('ask');
    await user.click(screen.getByRole('button', { name: DANGER_DIALOGS.bypass.confirm }));
    expect(usePrefs.getState().defaultMode).toBe('bypass');
    const bypass = screen.getByRole('button', { name: 'Default permission mode: Bypass' });
    expect(bypass).toHaveClass('text-error-foreground');
    expect(bypass).not.toHaveClass('text-foreground'); // cn() drops the variant's colour: no CSS-order fight
  });
  it('sandbox cleanup (IDX-191): Never is the default and says so; a number is a choice from the list, a saved custom one stays listed', async () => {
    let days = 0;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: days }), 'settings.set': (p) => { days = p.sandboxCleanupDays ?? days; return { sandboxCleanupDays: days }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    expect(screen.getByText('Archive idle sandboxes after')).toBeInTheDocument();
    expect(screen.getByText('Sandboxes stay until you archive or discard them.')).toBeInTheDocument();
    const trigger = await screen.findByRole('button', { name: 'Archive idle sandboxes after: Never' });
    await user.click(trigger);
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => i.textContent?.trim())[0]).toBe('Never');
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemcheckbox', { name: '30 days' }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ sandboxCleanupDays: 30 });
    await screen.findByRole('button', { name: 'Archive idle sandboxes after: 30 days' });
  });
  it('tidy up empty chats (IDX-192): off by default, can be turned on', async () => {
    let on: boolean | undefined;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, ...(on === undefined ? {} : { tidyEmptyChats: on }) }), 'settings.set': (p) => { on = p.tidyEmptyChats ?? on; return { sandboxCleanupDays: 0, ...(on === undefined ? {} : { tidyEmptyChats: on }) }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    const box = await screen.findByRole('switch', { name: 'Tidy up empty chats' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ tidyEmptyChats: true });
    await waitFor(() => expect(box).toBeChecked());
  });
  it('auto-continue after restart (ticket 422): off by default, per-project Follow / On / Off', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', projects: { p1: makeProject({ id: 'p1', name: 'Alpha' }) } } });
    const box = await screen.findByRole('switch', { name: 'Auto-continue interrupted work after restart' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).not.toBeChecked();
    expect(screen.getByText(/never continued for you/)).toBeInTheDocument();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ autoContinueInterrupted: true });
    const row = await screen.findByTestId('auto-continue-projects');
    await user.click(within(row).getByRole('tab', { name: 'On' }));
    expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ autoContinueByProject: { p1: true } });
  });
  it('sub-agent progress lines (IDX-342): on by default, says the cost in plain words, can be turned off', async () => {
    let on: boolean | undefined;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, ...(on === undefined ? {} : { agentProgressSummaries: on }) }), 'settings.set': (p) => { on = p.agentProgressSummaries ?? on; return { sandboxCleanupDays: 0, ...(on === undefined ? {} : { agentProgressSummaries: on }) }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    const box = await screen.findByRole('switch', { name: 'Sub-agent progress lines' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    expect(screen.getByText(/about one cheap cached call every 30 seconds/)).toBeInTheDocument();
    await user.click(box);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ agentProgressSummaries: false });
    await waitFor(() => expect(box).not.toBeChecked());
  });
  it('appearance radio sets the theme', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  });
  it('accounts (ticket 68): built-ins and added accounts by CLI, metered badge, status from safe checks, Sign in only where a CLI login exists', async () => {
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
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    expect(await screen.findByRole('heading', { name: 'Accounts' })).toBeInTheDocument();
    const bedrock = await screen.findByText('Bedrock', { selector: '[data-testid="account-name"]' }); // the at-a-glance strip names it too
    const row = bedrock.closest('[data-account]') as HTMLElement;
    expect(within(row).getByText('Metered')).toBeInTheDocument();
    // ticket 82: "Bedrock" is already on the line above, so the status line does not repeat it.
    expect(await within(row).findByText(/Configured · profile work/)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Sign in/ })).toBeNull(); // metered: no CLI login, details only
    // ticket 78 (v0.1.8 review): a signed-in account no longer offers "Sign in"; its menu has Switch account / Sign out.
    expect(await screen.findByRole('button', { name: 'Signed in: Personal' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in Personal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Signed in: Gemini' })).toBeInTheDocument();
    expect(client.calls.filter((c) => c.method === 'account.status').map((c) => (c.params as { id: string }).id).sort()).toEqual(['b1', 'gemini', 'personal']);
  });
  it('about shows versions and drives updates', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    expect(await screen.findByText('0.0.0-test')).toBeInTheDocument();
    expect(screen.getByText('0.1.0-test')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(pm().update.check).toHaveBeenCalled();
    act(() => push({ state: 'ready', version: '0.2.0' }));
    await user.click(screen.getByRole('button', { name: 'Restart to update' }));
    expect(pm().update.install).toHaveBeenCalled();
  });
  it('about gives visible feedback in every update state, and Check stays available when an update is ready (IDX-226)', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    await screen.findByText('0.0.0-test');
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
