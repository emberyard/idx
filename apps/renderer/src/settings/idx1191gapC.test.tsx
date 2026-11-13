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

  it('a section is hairlines on the dialog, hints rest hidden, and theme is the word control', () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const section = document.querySelector('[data-settings-section="Colour scheme"]') as HTMLElement;
    expect(section.querySelector('[data-kit="card"]')).toBeNull();
    expect(section.querySelector('h2')).toHaveClass('group-label');
    const theme = section.querySelector('[data-settings-row]') as HTMLElement;
    expect(theme.className).toMatch(/\bborder-b\b/);
    expect(document.querySelector('[data-theme-swatch]')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
    const row = document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement;
    expect(row.className).toMatch(/\bmin-h-9\b/);
    expect(row.className).not.toMatch(/\bmin-h-12\b/);
    expect(row.querySelector('[data-setting-help]')).toHaveAttribute('data-help-rest', '');
  });

  it('the hint rule clips a resting line and leaves an error line alone', () => {
    expect(css).toContain('[data-settings-row]:not(:hover):not(:focus-within) [data-help-rest]');
  });
});
