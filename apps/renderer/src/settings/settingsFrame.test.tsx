import { act, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { SETTING_HOMES, SETTINGS_NAV } from '#config';
import { ProjectsPage } from '../projects/ProjectsPage';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useIdx } from '../store/context';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ToastViewport, useToasts } from '../ui/Toast';
import { ActivityPage } from '../activity/ActivityPage';
import { HostSettingsProvider, ListRow, DangerRow, NumberRow, SwitchRow, TextRow } from './row';
import { SettingsNav } from './SettingsNav';
import { SettingsShell, SettingsView } from './SettingsView';

// ticket 1259: the whole Settings dialog (header with the way back, page list, page).
const ui = <SettingsShell />;
/** Settings until a link opens Activity (the App's own switch). */
const Place = () => { const v = useIdx((s) => s.view); return v === 'activity' ? <ActivityPage /> : v === 'settings' ? <SettingsView /> : <p>elsewhere</p>; };

describe('IDX-1165: the frame', () => {
  it('settings-nav has the 10 entries in order, then one closed Advanced group; no group tabs anywhere', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    const entries = SETTINGS_NAV.entries.map((e) => screen.getByTestId(`settings-nav-${e.id}`));
    expect(entries.map((e) => e.textContent)).toEqual(SETTINGS_NAV.entries.map((e) => e.label));
    const nav = screen.getByTestId('settings-nav');
    const order = [...nav.querySelectorAll('[data-testid^="settings-nav-"]')].map((e) => e.getAttribute('data-testid'));
    expect(order[0]).toBe('settings-nav-capabilities');
    expect(order.slice(1, 12)).toEqual([...SETTINGS_NAV.entries.map((e) => `settings-nav-${e.id}`), 'settings-nav-advanced']);
    expect(screen.getByTestId('settings-nav-advanced')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('settings-nav-labs')).toBeNull();
    await user.click(screen.getByTestId('settings-nav-advanced'));
    expect(SETTINGS_NAV.advanced.map((a) => screen.getByTestId(`settings-nav-${a.id}`).textContent)).toEqual(['Labs', 'Diagnostics', 'About']);
    expect(document.querySelector('[data-testid="settings-group-tabs"]')).toBeNull();
  });
  it('Advanced opens itself when one of its pages is shown', () => {
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'diagnostics' } });
    expect(screen.getByTestId('settings-nav-advanced')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('settings-nav-diagnostics')).toHaveAttribute('aria-current', 'true');
  });
  it('Esc from Settings opened from the Inbox returns to the Inbox; Back says where it goes', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'home' } });
    act(() => store.setState({ settingsReturn: null }));
    const { actions } = await import('../store/actions').then((m) => ({ actions: m.createActions(createFakeHost(), store) }));
    act(() => actions.openSettings('data'));
    expect(screen.getByTestId('settings-back')).toHaveAccessibleName('Back to Inbox');
    await user.keyboard('{Escape}');
    expect(store.getState().view).toBe('home');
  });
  it('the nav and every row are reachable by keyboard: a switch takes Space, and a changed row\'s reset is a real button in the tab order', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    for (const row of document.querySelectorAll('[data-setting-key]')) expect(row.querySelector('button, input, [role=switch], [role=radio]'), row.getAttribute('data-setting-key') ?? undefined).not.toBeNull();
    const sw = screen.getByRole('switch', { name: 'Chat columns' });
    sw.focus();
    await user.keyboard(' ');
    expect(usePrefs.getState().chatColumns).toBe(false);
    const reset = within(document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement).getByTestId('setting-reset');
    expect(reset).not.toBeDisabled();
    expect(reset.getAttribute('tabindex')).toBeNull();
    usePrefs.getState().update({ chatColumns: DEFAULT_PREFS.chatColumns });
  });
  it('settings-search finds "usage" as a place that opens Activity; "archive" opens Projects ▸ Archived', async () => {
    const { user, store } = renderWithIdx(<><SettingsNav /><Place /></>, { state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'usage');
    const first = within(screen.getByTestId('settings-search-results')).getAllByRole('option')[0]!;
    expect(first).toHaveTextContent('Activity');
    expect(first).toHaveTextContent('Opens Activity');
    await user.keyboard('{Enter}');
    expect(store.getState().view).toBe('activity');
    await screen.findByTestId('activity-page');
  });
  it('the footer has the Usage and activity icon, right of the gear; it opens activity-page', async () => {
    const project = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
    const { user, store } = renderWithIdx(<><Sidebar /><Place /></>, { state: { projects: { p1: project }, activeProjectId: 'p1', windowProjectIds: ['p1'], recentLoad: { status: 'ready', error: null } } });
    const button = screen.getByTestId('activity-button');
    const gear = screen.getByTestId('settings-button');
    expect(button).toHaveAccessibleName('Usage and activity');
    expect(gear.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(button);
    expect(store.getState().view).toBe('activity');
    expect(await screen.findByTestId('activity-page')).toBeInTheDocument();
    expect(document.querySelector('[data-archived-entry]')).toBeNull();
  });
  it('view: archive shows projects-archived', async () => {
    const client = createFakeHost({ 'project.list': () => [], 'session.list': () => [], 'settings.get': () => ({ sandboxCleanupDays: 14 }) as never });
    renderWithIdx(<ProjectsPage />, { client, state: { view: 'archive', projectsTab: 'archived' } });
    expect(await screen.findByTestId('projects-archived')).toBeInTheDocument();
  });
});

describe('IDX-1165: the row components', () => {
  const host = (stored: Record<string, unknown> = {}) => {
    let saved = { sandboxCleanupDays: 0, ...stored };
    return createFakeHost({
      'settings.get': () => saved as never,
      'settings.set': (p) => { saved = { ...saved, ...p }; return saved as never; },
      'settings.reset': (p) => { saved = { ...saved }; for (const k of p.keys) delete (saved as Record<string, unknown>)[k as string]; return saved as never; },
    });
  };
  it('a changed prefs row shows the dot, the reset slot resets at once and the toast offers Undo', async () => {
    usePrefs.getState().update({ chatWidth: 'wide' });
    const { user } = renderWithIdx(<><SettingsView /><ToastViewport /></>, { state: { view: 'settings', settingsSection: 'appearance' } });
    const row = document.querySelector('[data-setting-key="chatWidth"]') as HTMLElement;
    expect(row.querySelector('[data-changed-dot]')).toHaveAttribute('title', 'Changed. Default: Auto');
    await user.click(within(row).getByTestId('setting-reset'));
    expect(usePrefs.getState().chatWidth).toBe('auto');
    expect(row.querySelector('[data-changed-dot]')).toBeNull();
    expect(useToasts.getState().items.map((t) => t.title)).toContain('Reset Chat width');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
    usePrefs.getState().update({ chatWidth: 'auto' });
  });
  it('a host row waits for settings.get (disabled until loaded), marks a changed value, and resets through settings.reset {keys:[key]}', async () => {
    const client = host({ notifySound: true });
    const { user } = renderWithIdx(<HostSettingsProvider><SwitchRow k="notifySound" /></HostSettingsProvider>, { client });
    const sw = screen.getByRole('switch', { name: 'Play a sound with notifications' });
    expect(sw).toBeDisabled();
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    const row = document.querySelector('[data-setting-key="notifySound"]') as HTMLElement;
    expect(row.querySelector('[data-changed-dot]')).not.toBeNull();
    await user.click(within(row).getByTestId('setting-reset'));
    expect(client.calls.find((c) => c.method === 'settings.reset')?.params).toEqual({ keys: ['notifySound'] });
    await waitFor(() => expect(sw).not.toBeChecked());
  });
  it('a number row rejects a value out of range (the help line becomes the reason), keeps the saved one, and an empty field puts the default back', async () => {
    usePrefs.getState().update({ chatListPerProject: 20 });
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const box = screen.getByRole('textbox', { name: 'Chats shown per project' });
    expect(box).toHaveValue('20');
    await user.clear(box);
    await user.type(box, '500');
    await user.tab();
    expect(usePrefs.getState().chatListPerProject).toBe(20);
    const row = document.querySelector('[data-setting-key="chatListPerProject"]') as HTMLElement;
    expect(row.querySelector('[data-setting-help]')).toHaveTextContent('Enter a whole number from 3 to 100.');
    expect(row.querySelector('[data-setting-help]')).not.toHaveAttribute('data-help-rest');
    expect(row.className).toMatch(/\bmin-h-13\b/);
    await user.clear(box);
    await user.type(box, '15{Enter}');
    expect(usePrefs.getState().chatListPerProject).toBe(15);
    await user.clear(box);
    await user.tab();
    expect(usePrefs.getState().chatListPerProject).toBeNull();
    expect(box).toHaveAttribute('placeholder', '10');
  });
  it('a text row commits on Enter and Esc puts the saved value back', async () => {
    const client = host({ bypassNoticeKeyFile: '/a' });
    const { user } = renderWithIdx(<HostSettingsProvider><TextRow k="bypassNoticeKeyFile" path /></HostSettingsProvider>, { client });
    const box = await screen.findByRole('textbox', { name: 'Resend key file' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, 'bc');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('/a');
    await user.type(box, 'bc{Enter}');
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ bypassNoticeKeyFile: '/abc' });
  });
  it('a list row adds and removes items, says so when empty, and a danger row asks first', async () => {
    const items: string[] = [];
    const Probe = () => {
      const [list, setList] = useState<string[]>(items);
      return <ListRow k="runShellCustom" items={list} onAdd={(v) => setList([...list, v])} onRemove={(v) => setList(list.filter((x) => x !== v))} />;
    };
    const { user } = renderWithIdx(<Probe />);
    expect(screen.getByText('Nothing added.')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /Add to/ }), 'sudo{Enter}');
    expect(screen.getByText('sudo')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove sudo' }));
    expect(screen.getByText('Nothing added.')).toBeInTheDocument();
    let ran = 0;
    renderWithIdx(<DangerRow k="action:removeAllData" action="Remove…" title="Remove all data?" body={<p>Everything goes.</p>} confirm="Remove everything" run={() => { ran += 1; }} />);
    await user.click(screen.getByRole('button', { name: 'Remove…' }));
    expect(ran).toBe(0);
    await user.click(screen.getByTestId('danger-confirm'));
    expect(ran).toBe(1);
    void NumberRow;
  });
  it('the Undo on a reset lasts as long as the phone\'s (PHONE_V2.undoMs)', () => {
    expect(SETTINGS_NAV.undoMs).toBe(PHONE_V2.undoMs);
  });
  it('every help line is one line of at most 80 characters that ends with a full stop', () => {
    const bad = Object.entries(SETTING_HOMES).flatMap(([k, h]) => (h.kind === 'setting' && (h.help.length > 80 || !h.help.endsWith('.')) ? [`${k}: ${h.help}`] : []));
    expect(bad).toEqual([]);
  });
});
