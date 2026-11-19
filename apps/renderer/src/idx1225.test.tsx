import { DANGER_DIALOGS, LABS, SETTING_HOMES, SETTINGS_NAV, SMART_TITLES, USAGE_STRIP } from '#config';
import { folderShown } from '@idx/protocol/config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from './test/render';
import { SettingsShell } from './settings/SettingsView';
import type { LabRow } from '@idx/protocol/schemas';
import { labLine } from './settings/LabsSettings';

describe('IDX-1225 settings, projects, usage copy', () => {
  it('settings fills the window and the page can fade', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const pane = document.querySelector('[data-settings-dialog]') as HTMLElement;
    expect(pane).toHaveAttribute('data-settings-pane', 'full');
    expect(pane.className).toContain('h-full');
    expect(pane.className).toContain('w-full');
    expect(pane.className).not.toContain('h-settings-dialog-h');
    expect(document.querySelector('[data-settings-scrim]')?.className).not.toContain('dialog-backdrop');
    expect(document.querySelector('.edge-fade-y')).not.toBeNull();
    expect(screen.getByText('Which assistant a new chat uses. Last used follows you.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accounts' })).toBeInTheDocument();
    expect(screen.queryByText(/The CLI a new chat/)).toBeNull();
    expect(screen.queryByText('Accounts & CLIs')).toBeNull();
  });

  it('plain words for the assistant choice, labs, and a shortened folder', () => {
    const home = SETTING_HOMES.newChatCli;
    expect(home && home.kind === 'setting' ? home.help : '').toMatch(/Which assistant/);
    expect(SETTINGS_NAV.entries.find((e) => e.id === 'profiles')?.label).toBe('Accounts');
    expect(SMART_TITLES.copy.gemini).toBe('Fast online model');
    expect(LABS.copy.keepsData).toBe('Turning it off keeps what it made.');
    expect(folderShown('/private/tmp/idx-lab/repo')).toBe('…/idx-lab/repo');
    expect(folderShown('/Users/ada/code/repo')).toBe('~/code/repo');
    expect(DANGER_DIALOGS.archiveDelete.removeLost('/private/tmp/idx-lab/repo')).not.toContain('/private/tmp');
    expect(DANGER_DIALOGS.archiveDelete.removeLost('/private/tmp/idx-lab/repo')).toContain('Folder: …/idx-lab/repo');
    expect(labLine({ id: 'x', what: 'A feature you can try.' } as LabRow)).toBe('A feature you can try.');
    expect(USAGE_STRIP.copy.usedOf(88, 'Weekly')).toBe('88% of the weekly limit used');
  });
});
