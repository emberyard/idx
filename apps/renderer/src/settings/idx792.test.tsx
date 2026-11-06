import { DISPLAY, GEMINI_MODE_COPY, GEMINI_UNAVAILABLE_MODES, MCP, SIMPLER } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { SettingsNav, groupTabs, simplerGroupOf } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { Row } from './parts';

const ui = <><SettingsNav /><SettingsView /></>;

describe('IDX-792 settings round 2', () => {
  it('S15: Data has an Archive row and no Archive tab', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'data' } });
    expect(screen.queryByRole('tab', { name: 'Archive' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Data' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open the Archive' }));
    expect(store.getState().view).toBe('archive');
  });

  it('S21: a tab does not repeat its section name, and Shortcuts sits under Appearance', () => {
    const data = simplerGroupOf('data');
    expect(groupTabs(data).map((t) => t.label)).not.toContain('Data');
    expect(SIMPLER.sections.map((s) => s.id)).not.toContain('shortcuts');
    expect(simplerGroupOf('shortcuts').id).toBe('appearance');
    expect(groupTabs(simplerGroupOf('appearance')).map((t) => t.label)).toContain('Shortcuts');
  });

  it('S24 (ticket 938): Display size is one row; Reset shows off the default; a window\'s own size is said with the way back', async () => {
    const { usePrefs } = await import('../theme/prefs');
    const { preload } = await import('../host/preload');
    usePrefs.getState().update({ displaySize: 'large', displaySizeByWindow: { [preload().windowId]: 'xlarge' } });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    expect(screen.getAllByRole('radiogroup', { name: /Display size/ })).toHaveLength(1);
    expect(screen.queryByText(DISPLAY.copy.thisWindow)).toBeNull();
    expect(screen.getByText(DISPLAY.copy.windowOwn(DISPLAY.labels.xlarge, '', ).split(' (')[0]!, { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: DISPLAY.copy.useEverywhere }));
    expect(usePrefs.getState().displaySizeByWindow[preload().windowId]).toBeUndefined();
    await user.click(screen.getByRole('button', { name: DISPLAY.copy.reset }));
    expect(usePrefs.getState().displaySize).toBe(DISPLAY.default);
  });

  it('S25: the settings column is capped', () => {
    const { container } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(container.querySelector('[data-settings-layout]')?.className).toContain('max-w-settings-column');
  });

  it('S20: a long description cuts on a word until More', async () => {
    const text = `${'word '.repeat(80)}end`;
    const { user } = renderWithIdx(<Row label="Long" description={text}><span>c</span></Row>);
    const more = screen.getByRole('button', { name: SIMPLER.copy.more });
    expect(screen.queryByText(text)).toBeNull();
    expect(document.body.textContent).toMatch(/word…/);
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SIMPLER.copy.less })).toHaveAttribute('aria-expanded', 'true');
  });

  it('S29: tool servers and Gemini modes do not show internal ids', () => {
    expect(MCP.copy.menuEntry).toBe('Tool servers…');
    expect(MCP.copy.title).not.toMatch(/MCP/);
    expect(GEMINI_MODE_COPY['accept-edits']).not.toMatch(/auto_edit/);
    expect(GEMINI_UNAVAILABLE_MODES.auto).not.toMatch(/auto_edit/);
  });
});
