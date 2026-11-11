import { RUN_SHELL, SETTING_HOMES } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { RunShellSettings, runShellIsDefault } from './RunShellSettings';

const home = (k: string): string => (SETTING_HOMES[k] as { label: string }).label;

const S = RUN_SHELL.settings;

beforeEach(() => usePrefs.setState({ ...DEFAULT_PREFS }));

describe('IDX-541 Settings ▸ Run shell commands from chat', () => {
  it('defaults: on, ask only for risky text, every kind ticked, no own words; no row shows a changed dot', () => {
    renderWithIdx(<RunShellSettings />);
    expect(screen.getByRole('switch', { name: home('runShellEnabled') })).toBeChecked();
    expect(screen.getByRole('switch', { name: home('runShellConfirmAll') })).not.toBeChecked();
    const list = document.querySelector('[data-run-risky]') as HTMLElement;
    expect(within(list).getAllByRole('switch')).toHaveLength(RUN_SHELL.risky.length);
    for (const c of within(list).getAllByRole('switch')) expect(c).toBeChecked();
    expect(document.querySelector('[data-changed-dot]')).toBeNull();
    expect(screen.getByRole('region', { name: S.group })).toBeInTheDocument();
    const risky = screen.getByText('Deletes a whole folder').closest('li') as HTMLElement;
    expect(risky.querySelector('code')?.textContent).toBe('rm -rf');
    // one row per key, found by its home key
    for (const k of ['runShellEnabled', 'runShellConfirmAll', 'runShellOff', 'runShellCustom']) expect(document.querySelectorAll(`[data-setting-key=${k}]`)).toHaveLength(1);
  });
  it('untick a kind, switch on Ask before every Run, add and remove your own word, then the kinds row reset puts its value back', async () => {
    const { user } = renderWithIdx(<RunShellSettings />);
    await user.click(screen.getByRole('switch', { name: 'Runs as administrator' }));
    expect(usePrefs.getState().runShellOff).toEqual(['sudo']);
    await user.click(screen.getByRole('switch', { name: home('runShellConfirmAll') })); // Ask before every Run
    expect(usePrefs.getState().runShellConfirmAll).toBe(true);
    // the reset would make the app ask less, so this row has the dot and no reset icon
    expect(document.querySelector('[data-setting-key=runShellConfirmAll] [data-changed-dot]')).not.toBeNull();
    expect(document.querySelector('[data-setting-key=runShellConfirmAll] [data-testid=setting-reset]')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: `Add to ${home('runShellCustom')}` }), 'terraform destroy{Enter}');
    expect(usePrefs.getState().runShellCustom).toEqual(['terraform destroy']);
    expect(screen.getByText('terraform destroy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: S.custom.remove('terraform destroy') }));
    expect(usePrefs.getState().runShellCustom).toEqual([]);
    // the kinds row has a reset slot: it puts the list back to "every kind asks"
    const kinds = document.querySelector('[data-setting-key=runShellOff]') as HTMLElement;
    await user.click(within(kinds).getByRole('button', { name: /Reset to default/ }));
    expect(usePrefs.getState().runShellOff).toEqual([]);
    await user.click(screen.getByRole('switch', { name: home('runShellConfirmAll') }));
    expect(runShellIsDefault(usePrefs.getState())).toBe(true);
  });
  it('turning Run off hides its other settings', async () => {
    const { user } = renderWithIdx(<RunShellSettings />);
    await user.click(screen.getByRole('switch', { name: home('runShellEnabled') }));
    expect(usePrefs.getState().runShellEnabled).toBe(false);
    expect(document.querySelector('[data-run-risky]')).toBeNull();
  });
  it('stored values are cleaned: unknown kinds and junk are dropped, duplicates collapse', () => {
    const p = sanitizePrefs({ runShellEnabled: false, runShellConfirmAll: true, runShellOff: ['sudo', 'nope', 7, 'sudo'], runShellCustom: [' a ', 'a', '', 5, 'b'] });
    expect(p).toMatchObject({ runShellEnabled: false, runShellConfirmAll: true, runShellOff: ['sudo'], runShellCustom: ['a', 'b'] });
    expect(sanitizePrefs({})).toMatchObject({ runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [] });
  });
});
