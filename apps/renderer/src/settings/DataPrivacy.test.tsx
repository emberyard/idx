import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DATA_REMOVAL } from '#config';
import type { MenuCommand } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { ToastViewport } from '../ui';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';

const ui = <><SettingsNav /><SettingsView /></>;
const openFolds = async (user: { click: (e: Element) => Promise<void> }) => { for (const t of document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]')) await user.click(t); };
const data = { state: { view: 'settings' as const, settingsSection: 'data' as const } };

describe('Settings ▸ Data & privacy (IDX-51)', () => {
  it('lists every IDX location from main, with Show in Finder for the ones that exist, and the Keychain item', async () => {
    const { user } = renderWithIdx(ui, data);
    expect(screen.getByRole('heading', { name: 'Data and about' })).toBeInTheDocument();
    await openFolds(user);
    expect(await screen.findByText('/Users/r/Library/Application Support/IDX')).toBeInTheDocument();
    expect(screen.getByText('/Users/r/Library/Caches/@idxdesktop-updater')).toBeInTheDocument();
    expect(screen.getByText('Not created')).toBeInTheDocument();
    expect(screen.getByText('Keychain item "IDX Safe Storage"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show Preferences in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/Library/Preferences/dev.emberyard.idx.plist');
    expect(screen.getByText(/Not part of IDX data/)).toBeInTheDocument();
    expect(screen.getByText(/drag IDX from Applications to the Bin/)).toBeInTheDocument();
  });

  it('confirms with the exact list and only arms once IDX is typed; cancelling removes nothing', async () => {
    const { user } = renderWithIdx(ui, data);
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    const list = within(dialog).getByRole('list', { name: 'Will be deleted' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '/Users/r/Library/Application Support/IDX',
      '/Users/r/Library/Preferences/dev.emberyard.idx.plist',
      'Keychain item "IDX Safe Storage"',
    ]);
    const go = within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm });
    expect(go).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), 'idx');
    expect(go).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pm().removeAllData).not.toHaveBeenCalled();
  });

  it('typing IDX arms "Quit and remove", which asks main to remove and quit', async () => {
    const { user } = renderWithIdx(ui, data);
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), 'IDX');
    await user.click(within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm }));
    expect(pm().removeAllData).toHaveBeenCalledOnce();
  });

  it('shows main\'s refusal instead of pretending it worked', async () => {
    vi.mocked(pm().removeAllData).mockResolvedValue({ ok: false, message: 'not an IDX path: /Users/r/Projects' });
    const { user } = renderWithIdx(<>{ui}<ToastViewport /></>, data);
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), 'IDX');
    await user.click(within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm }));
    expect(await screen.findByText('not an IDX path: /Users/r/Projects')).toBeInTheDocument();
  });

  it('refuses while chats are running, so the quit prompt never shows (and can never be cancelled mid-removal)', async () => {
    const client = createFakeHost({ 'session.list': () => [makeSession({ id: 's1', status: 'working' }), makeSession({ id: 's2', status: 'idle' })] });
    const { user } = renderWithIdx(<>{ui}<ToastViewport /></>, { ...data, client });
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), 'IDX');
    await user.click(within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm }));
    expect(await screen.findByText(DATA_REMOVAL.copy.running(1))).toBeInTheDocument();
    expect(pm().removeAllData).not.toHaveBeenCalled();
  });

  it('needs the name exactly: surrounding spaces do not arm it', async () => {
    const { user } = renderWithIdx(ui, data);
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), ' IDX ');
    expect(within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm })).toBeDisabled();
  });

  it('Help ▸ Uninstall IDX… opens this page', async () => {
    const subs: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { subs.push(cb); return () => {}; });
    function Keys() { useGlobalShortcuts(); return null; }
    const { store } = renderWithIdx(<Keys />, { state: { view: 'chat' } });
    act(() => { for (const s of subs) s(DATA_REMOVAL.menuCommand); });
    await waitFor(() => expect(store.getState().view).toBe('settings'));
    expect(store.getState().settingsSection).toBe('data');
  });

  it('a folder the app cannot list says what to do next, not the raw path', async () => {
    vi.spyOn(pm(), 'dataPlan').mockRejectedValueOnce(new Error('not an IDX Dev path: /private/tmp/scratch'));
    const { user } = renderWithIdx(ui, data);
    await openFolds(user);
    expect(await screen.findByText(DATA_REMOVAL.copy.listFailedTitle)).toBeInTheDocument();
    expect(screen.getByText(DATA_REMOVAL.copy.listFailedBody)).toBeInTheDocument();
    expect(screen.queryByText(/not an IDX Dev path/)).toBeNull();
    expect(screen.queryByText(/\/private\/tmp/)).toBeNull();
  });
});
