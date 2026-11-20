import { LABS, LAYOUT, SETTING_HOMES, SETTINGS_NAV, SMART_TITLES, USAGE_STRIP } from '#config';
import { folderShown } from '@idx/protocol/config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from './test/render';
import { SettingsShell } from './settings/SettingsView';
import type { LabRow } from '@idx/protocol/schemas';
import { labLine } from './settings/LabsSettings';

describe('settings, projects, usage copy', () => {
  it('settings fills the window and the page can fade', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const pane = document.querySelector('[data-settings-dialog]') as HTMLElement;
    expect(pane).toHaveAttribute('data-settings-pane', 'full');
    // N10-95-02: Settings is a page in the main area (Claude, Codex): it fills the main column beside the sidebar, not the whole window.
    expect(pane.className).toContain('h-full');
    expect(pane.className).toContain('w-full');
    expect(document.querySelector('[data-settings-scrim]')?.className).not.toMatch(/\bfixed\b/);
    expect(pane.className).not.toContain('h-settings-dialog-h');
    expect(document.querySelector('[data-settings-scrim]')?.className).not.toContain('dialog-backdrop');
    expect(document.querySelector('.edge-fade-y')).not.toBeNull();
    expect(screen.getByText('The agent a new chat starts on. Last used follows you.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accounts & agents' })).toBeInTheDocument();
    expect(screen.queryByText(/The CLI a new chat/)).toBeNull();
    expect(screen.queryByText('Accounts & CLIs')).toBeNull();
  });

  it('plain words for the assistant choice, labs, and a shortened folder', () => {
    const home = SETTING_HOMES.newChatCli;
    expect(home && home.kind === 'setting' ? home.help : '').toMatch(/The agent a new chat starts on/);
    expect(SETTINGS_NAV.entries.find((e) => e.id === 'profiles')?.label).toBe('Accounts & agents');
    expect(SMART_TITLES.copy.gemini).toBe('Fast online model (Google)');
    expect(LABS.copy.keepsData).toBe('Turning it off keeps what it made.');
    expect(folderShown('/private/tmp/idx-lab/repo')).toBe('/tmp/idx-lab/repo');
    expect(folderShown('/Users/ada/code/repo')).toBe('~/code/repo');
    expect(labLine({ id: 'x', what: 'A feature you can try.' } as LabRow)).toBe('A feature you can try.');
    expect(USAGE_STRIP.copy.usedOf(88, 'Weekly')).toBe('88% of the weekly limit used');
  });

  it('no drag strip of its own (the top bar keeps the window buttons clear); the column stays one readable width beside the nav', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2560 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    expect(document.querySelector('[data-settings-titlebar]')).toBeNull();
    const column = screen.getByTestId('settings-column');
    expect(column.style.maxWidth).toBe(`${LAYOUT.settingsColumnWidth}px`);
    // N10-81-02: nav and column read as one group: the column sits 48 px right of the nav, not centred in the leftover width.
    expect(column.className).toContain('ml-12');
    expect(column.className).not.toContain('mx-auto');
  });
});
