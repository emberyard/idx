import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { openFolds } from '../test/openFolds';
import { SettingsView } from './SettingsView';

const page = (section: string, extra: Record<string, unknown> = {}) => renderWithIdx(<SettingsView />, { client: createFakeHost({ 'settings.get': () => ({}), ...extra } as never), state: { view: 'settings', settingsSection: section as never } });

describe('IDX-1183 round 2: Settings', () => {
  it('R2-46: the status line with a path and an env name is behind Details, not on the page', async () => {
    const { user } = page('profiles', { 'claude.check': () => ({ found: true, path: '/private/tmp/x/claude', source: 'env', version: '2.1.295', signedIn: true, tried: [] }) });
    await openFolds();
    await screen.findByRole('textbox', { name: 'Claude Code path' });
    expect(screen.queryByText(/IDX_CLAUDE_PATH/)).toBeNull();
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!);
    expect(await screen.findByText(/IDX_CLAUDE_PATH/)).toBeInTheDocument();
  });

  it('R2-46: one Add account on the page and no strip of accounts repeating the cards', async () => {
    page('profiles');
    await screen.findByRole('region', { name: 'Claude' });
    expect(screen.getAllByRole('button', { name: 'Add account' })).toHaveLength(1);
    expect(document.querySelector('[data-testid="glance-strip"]')).toBeNull();
  });

  it('R2-48: a row\'s long words are an info button that shows on hover, not a "More" link in the line', async () => {
    const { user } = page('general');
    await screen.findByRole('heading', { level: 1, name: 'Chats' });
    const more = screen.getAllByRole('button', { name: 'More' });
    expect(more.length).toBeGreaterThan(0);
    expect(more[0]!).toHaveAttribute('data-reveal'); // ticket 1339: the kit reveal (row hover or focus)
    expect(document.querySelector('[data-setting-help] a, [data-setting-help] [data-kit=link]')).toBeNull();
    await user.click(more[0]!);
    expect(more[0]).toHaveAttribute('aria-expanded', 'true');
  });

  it('ticket 1259: the column is one readable width (760), centred in the dialog\'s page area beside the 213 px page list', async () => {
    page('general');
    const col = await screen.findByTestId('settings-column');
    expect(LAYOUT.settingsColumnWidth).toBe(760);
    expect(col.style.maxWidth).toBe('760px');
    expect(col.className).toContain('mx-auto');
  });

  it('R2-49: a `command` in a help line is drawn as code, never as backticks', async () => {
    page('connections', { 'jira.status': () => ({ configured: false }), 'mcp.status': () => ({ servers: [], sessionId: null }) });
    await screen.findByRole('heading', { level: 1, name: 'Tools and memory' });
    await waitFor(() => expect(document.body.textContent ?? '').not.toContain('`'));
  });

  it('R2-47: search matches fill the main pane while the rail keeps the pages', async () => {
    const { user } = renderWithIdx(<SettingsView />, { client: createFakeHost({ 'settings.get': () => ({}) } as never), state: { view: 'settings', settingsSection: 'general' } });
    const { useSettingsSearch } = await import('./searchStore');
    useSettingsSearch.getState().clear();
    await screen.findByRole('heading', { level: 1, name: 'Chats' });
    useSettingsSearch.getState().setQuery('notif');
    const list = await screen.findByTestId('settings-search-results');
    expect(within(list).getAllByRole('option').length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 1, name: 'Chats' })).toBeNull();
    void user;
    useSettingsSearch.getState().clear();
  });
});
