import { pageLabel } from './settings/settingsIndex';
import { LABS, LAYOUT, SETTING_HOMES, SMART_TITLES, USAGE_STRIP } from '#config';
import { folderShown } from '@idx/protocol/config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from './test/render';
import { SettingsShell } from './settings/SettingsView';
import type { LabRow } from '@idx/protocol/schemas';
import { labLine } from './settings/LabsSettings';

describe('settings, projects, usage copy', () => {
  it('ticket 1259: Settings is a centred kit dialog of the settings size, over a dimmed app, and the page can fade', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toHaveAttribute('data-kit', 'dialog');
    expect(dialog).toHaveAttribute('data-size', 'settings');
    expect(dialog.className).toContain('max-w-settings-dialog');
    expect(dialog.className).toContain('h-settings-dialog-h');
    expect(dialog.className).toContain('max-h-full');
    expect(document.querySelector('[data-dialog-scrim]')?.className).toContain('dialog-backdrop');
    expect(document.querySelector('[data-settings-pane]')).toHaveAttribute('data-settings-pane', 'dialog');
    expect(document.querySelector('.edge-fade-y')).not.toBeNull();
    expect(screen.getByText('The agent a new chat starts on. Last used follows you.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agents and accounts' })).toBeInTheDocument();
    expect(screen.queryByText(/The CLI a new chat/)).toBeNull();
    expect(screen.queryByText('Accounts & CLIs')).toBeNull();
  });

  it('ticket 1259: opening Settings focuses the dialog body, not the close button (no ring, no tooltip on open)', async () => {
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-settings-dialog]')));
    expect(document.activeElement).not.toBe(screen.getByTestId('settings-back'));
  });

  it('plain words for the assistant choice, labs, and a shortened folder', () => {
    const home = SETTING_HOMES.newChatCli;
    expect(home && home.kind === 'setting' ? home.help : '').toMatch(/The agent a new chat starts on/);
    expect(pageLabel('profiles')).toBe('Agents and accounts');
    expect(SMART_TITLES.copy.gemini).toBe('Fast online model (Google)');
    expect(LABS.copy.keepsData).toBe('Turning it off keeps what it made.');
    expect(folderShown('/private/tmp/idx-lab/repo')).toBe('/tmp/idx-lab/repo');
    expect(folderShown('/Users/ada/code/repo')).toBe('~/code/repo');
    expect(labLine({ id: 'x', what: 'A feature you can try.' } as LabRow)).toBe('A feature you can try.');
    expect(USAGE_STRIP.copy.usedOf(88, 'Weekly')).toBe('88% of the weekly limit used');
  });

  it('ticket 1259: the header names Settings and holds the way back; the column is one readable width per window size', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2560 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const header = document.querySelector('[data-settings-header]') as HTMLElement;
    expect(header).toHaveTextContent('Settings');
    expect(header.querySelector('[data-testid="settings-back"]')).not.toBeNull();
    const column = screen.getByTestId('settings-column');
    // ticket 1259 (large display): from the huge breakpoint the dialog grows and its page column with it; under it the column is the laptop one.
    expect(column.style.maxWidth).toBe(`${LAYOUT.settingsColumnWidthLarge}px`);
    // N10-81-02: inside the 1030 dialog the page area is only ~817 px, so the column is centred there; nav and column are one group.
    expect(column.className).toContain('mx-auto');
  });
});
