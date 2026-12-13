import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';
import { DISPLAY, GEMINI_MODE_COPY, LAYOUT, GEMINI_UNAVAILABLE_MODES, MCP, SIMPLER } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { Row } from './parts';

const ui = <><SettingsNav /><SettingsView /></>;

describe('IDX-792 settings round 2', () => {
  it('S15 (IDX-1165): Data has Archive rules that name where the archive is, no Open the Archive button and no Archive tab', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'data' } });
    await user.click(document.querySelector('[data-advanced-toggle="data"]')!); // IDX-1680: Archive rules sit in the closed Advanced fold
    expect(screen.queryByRole('tab', { name: 'Archive' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the Archive' })).toBeNull();
    expect(document.querySelector('[data-settings-section="Archive rules"]')).toHaveTextContent(/Projects.*Archived/);
  });

  it('S21 (IDX-1165, IDX-1441): one list (SETTINGS_LOOK); no tabs', () => {
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'data' } });
    expect(SETTINGS_LOOK.items.length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(document.querySelector('[data-testid="settings-group-tabs"]')).toBeNull();
  });

  it('S24 (ticket 938): Display size is one row; Reset shows off the default; a window\'s own size is said with the way back', async () => {
    const { usePrefs } = await import('../theme/prefs');
    const { preload } = await import('../host/preload');
    usePrefs.getState().update({ displaySize: 'large', displaySizeByWindow: { [preload().windowId]: 'xlarge' } });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    expect(screen.getByRole('button', { name: /^Display size:/ })).toBeInTheDocument();
    await user.click(document.querySelector('[data-advanced-toggle="appearance"]')!); // IDX-1680: the per-window size row sits in the closed Advanced fold
    expect(screen.queryByText(DISPLAY.copy.thisWindow)).toBeNull();
    expect(screen.getByText(DISPLAY.copy.windowOwn(DISPLAY.labels.xlarge, '', ).split(' (')[0]!, { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: DISPLAY.copy.useEverywhere }));
    expect(usePrefs.getState().displaySizeByWindow[preload().windowId]).toBeUndefined();
    await user.click(screen.getByRole('button', { name: /Reset to default: Display size/ }));
    expect(usePrefs.getState().displaySize).toBe(DISPLAY.default);
  });

  it('S25: the settings column is capped', () => {
    const { container } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect((container.querySelector('[data-settings-layout]') as HTMLElement | null)?.style.maxWidth).toBe(`${LAYOUT.settingsColumnWidth}px`);
  });

  it('S20: a long description is one line; the full sentence is the hover title', () => {
    const text = `${'word '.repeat(80)}end`;
    renderWithIdx(<Row label="Long" description={text}><span>c</span></Row>);
    const line = screen.getByText(text);
    expect(line).toHaveClass('line-clamp-3');
    expect(screen.getByRole('button', { name: SIMPLER.copy.more })).toBeInTheDocument();
  });

  it('S29: tool servers and Gemini modes do not show internal ids', () => {
    expect(MCP.copy.menuEntry).toBe('Tool connections…');
    expect(MCP.copy.title).not.toMatch(/MCP/);
    expect(GEMINI_MODE_COPY['accept-edits']).not.toMatch(/auto_edit/);
    expect(GEMINI_UNAVAILABLE_MODES.auto).not.toMatch(/auto_edit/);
  });
});
