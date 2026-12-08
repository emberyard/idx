import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { openFolds } from '../test/openFolds';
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
  it('ticket 1259: the page list is a panel of the dialog (panel fill, one hairline to the page) and every page has its icon', () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const nav = screen.getByTestId('settings-nav');
    expect(nav.className).toMatch(/\bbg-transparent\b/);
    expect(nav.querySelectorAll('[data-row-leading] svg').length).toBeGreaterThanOrEqual(8);
    const slot = document.querySelector('[data-settings-nav-slot]') as HTMLElement;
    expect(slot.className).toMatch(/\bbg-sidebar\b/);
    expect(slot.className).toMatch(/\bborder-e\b/);
    const field = nav.querySelector('[data-kit="search-field"]') as HTMLElement;
    expect(field.className).toMatch(/\bbg-transparent\b/);
    expect(field.className).not.toMatch(/\b(bg-card|bg-sidebar|bg-popover|bg-muted)\b/);
  });

  it('ticket 1259: each group is one kit card, rows inside it are split by hairlines (none under the last), help stays on the row at rest, theme is named once', async () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const section = document.querySelector('[data-settings-section="Appearance"]') as HTMLElement;
    expect(section.querySelectorAll('[data-kit="card"]')).toHaveLength(1);
    expect(section.querySelector('h2')).toBeNull();
    const theme = section.querySelector('[data-settings-row]') as HTMLElement;
    expect(theme.className).toMatch(/\bborder-b\b/);
    expect(theme.className).toMatch(/\blast:border-b-0\b/);
    expect(document.querySelector('[data-theme-swatch]')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
    await openFolds(); // IDX-1680: Chat columns sits in Advanced
    const row = document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement;
    expect(row.className).toMatch(/\bmin-h-13\b/);
    expect(row.className).toMatch(/\bpx-4\b/);
    const headed = document.querySelector('[data-settings-section="Chat"] h2') as HTMLElement;
    expect(headed.className).toMatch(/\bgroup-label\b/);
    const help = row.querySelector('[data-setting-help]') as HTMLElement;
    expect(help).not.toHaveAttribute('data-help-rest');
    expect(help.textContent).not.toBe('');
    expect(help.className).toMatch(/\btext-muted-foreground\b/);
  });

  it('nothing hides a settings hint until the pointer arrives', () => {
    expect(css).not.toContain('[data-help-rest]');
  });

  it('the new-chat row says which agent, in plain words', async () => {
    atDialogWidth();
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'profiles' } }); // IDX-1680: the New chats section is on Agents
    await screen.findByRole('region', { name: 'Claude' });
    const row = document.querySelector('[data-setting-key="newChatCli"]') as HTMLElement;
    expect(row.querySelector('[data-setting-help]')?.textContent).toMatch(/The agent a new chat starts on/);
    expect(row.textContent).not.toMatch(/CLI a new chat/);
  });
});
