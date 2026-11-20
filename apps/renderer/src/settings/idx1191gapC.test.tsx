import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { SettingsShell } from './SettingsView';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
const wide = Object.getOwnPropertyDescriptor(window, 'innerWidth');

/** Settings is a side list only at or above the top-nav breakpoint. jsdom's width is under it. */
function atDialogWidth(): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
}

afterEach(() => {
  if (wide) Object.defineProperty(window, 'innerWidth', wide);
});

describe('IDX-1191 batch C: settings surface', () => {
  it('the nav is words on the dialog surface: no row icons, no second fill, no column rule', () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const nav = screen.getByTestId('settings-nav');
    expect(nav.className).toMatch(/\bbg-transparent\b/);
    expect(nav.className).not.toMatch(/bg-sidebar|surface-grain|border-sidebar/);
    expect(nav.querySelector('[data-row-leading]')).toBeNull();
    const slot = document.querySelector('[data-settings-nav-slot]') as HTMLElement;
    expect(slot.className).not.toMatch(/\bborder-e\b|\bborder-r\b/);
    const field = nav.querySelector('[data-kit="search-field"]') as HTMLElement;
    expect(field.className).toMatch(/\bbg-transparent\b/);
    expect(field.className).not.toMatch(/\b(bg-card|bg-sidebar|bg-popover|bg-muted)\b/);
  });

  it('help stays on the row at rest, a one-row section keeps its hairline, and theme is named once', () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const section = document.querySelector('[data-settings-section="Colour scheme"]') as HTMLElement;
    expect(section.querySelector('[data-kit="card"]')).toBeNull();
    expect(section.querySelector('h2')).toBeNull();
    const theme = section.querySelector('[data-settings-row]') as HTMLElement;
    expect(theme.className).toMatch(/\bborder-b\b/);
    expect(theme.className).not.toMatch(/\blast:border-b-0\b/);
    expect(document.querySelector('[data-theme-swatch]')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
    const row = document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement;
    expect(row.className).toMatch(/\bmin-h-12\b/);
    expect(row.className).toMatch(/\bpy-1\.5\b/);
    expect(row.className).toMatch(/\bpx-0\b/);
    expect(row.className).not.toMatch(/\bpx-4\b/);
    const headed = document.querySelector('[data-settings-section="Window"] h2') as HTMLElement;
    expect(headed.className).not.toMatch(/\bpx-4\b/);
    const help = row.querySelector('[data-setting-help]') as HTMLElement;
    expect(help).not.toHaveAttribute('data-help-rest');
    expect(help.textContent).not.toBe('');
    expect(help.className).toMatch(/\btext-muted-foreground\b/);
  });

  it('nothing hides a settings hint until the pointer arrives', () => {
    expect(css).not.toContain('[data-help-rest]');
  });

  it('the new-chat row says which assistant, in plain words', () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const row = document.querySelector('[data-setting-key="newChatCli"]') as HTMLElement;
    expect(row.querySelector('[data-setting-help]')?.textContent).toMatch(/Which assistant a new chat uses/);
    expect(row.textContent).not.toMatch(/CLI a new chat/);
  });
});
