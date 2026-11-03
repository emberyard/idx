import { RUN_SHELL } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { RunShellSettings, runShellIsDefault } from './RunShellSettings';

const S = RUN_SHELL.settings;

beforeEach(() => usePrefs.setState({ ...DEFAULT_PREFS }));

describe('IDX-541 Settings ▸ Run shell commands from chat', () => {
  it('defaults: on, ask only for risky text, every kind ticked, no own words; Reset is dimmed', () => {
    renderWithIdx(<RunShellSettings />);
    expect(screen.getByRole('switch', { name: S.enabled.label })).toBeChecked();
    expect(screen.getByRole('switch', { name: S.confirmAll.label })).not.toBeChecked();
    const list = document.querySelector('[data-run-risky]') as HTMLElement;
    expect(within(list).getAllByRole('switch')).toHaveLength(RUN_SHELL.risky.length);
    for (const c of within(list).getAllByRole('switch')) expect(c).toBeChecked();
    expect(screen.getByRole('button', { name: S.reset })).toBeDisabled();
    const group = document.querySelector('[data-run-shell]') as HTMLElement;
    expect(within(group).getByText(S.group)).toBeInTheDocument();
    const risky = within(group).getByText('Deletes a whole folder').closest('li') as HTMLElement;
    expect(risky.className).toContain('text-left');
    expect(risky.querySelector('code')?.textContent).toBe('rm -rf');
  });
  it('untick a kind, switch on Ask before every Run, add and remove your own word, then Reset puts everything back', async () => {
    const { user } = renderWithIdx(<RunShellSettings />);
    await user.click(screen.getByRole('switch', { name: 'Runs as administrator' }));
    expect(usePrefs.getState().runShellOff).toEqual(['sudo']);
    await user.click(screen.getByRole('switch', { name: S.confirmAll.label })); // Ask before every Run
    expect(usePrefs.getState().runShellConfirmAll).toBe(true);
    await user.type(screen.getByRole('textbox', { name: S.custom.label }), 'terraform destroy{Enter}');
    expect(usePrefs.getState().runShellCustom).toEqual(['terraform destroy']);
    expect(screen.getByText('terraform destroy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: S.custom.remove('terraform destroy') }));
    expect(usePrefs.getState().runShellCustom).toEqual([]);
    await user.type(screen.getByRole('textbox', { name: S.custom.label }), 'x{Enter}');
    const reset = screen.getByRole('button', { name: S.reset });
    expect(reset).toBeEnabled();
    await user.click(reset);
    const p = usePrefs.getState();
    expect(runShellIsDefault(p)).toBe(true);
    expect(p).toMatchObject({ runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [] });
  });
  it('turning Run off hides its other settings', async () => {
    const { user } = renderWithIdx(<RunShellSettings />);
    await user.click(screen.getByRole('switch', { name: S.enabled.label }));
    expect(usePrefs.getState().runShellEnabled).toBe(false);
    expect(document.querySelector('[data-run-risky]')).toBeNull();
  });
  it('stored values are cleaned: unknown kinds and junk are dropped, duplicates collapse', () => {
    const p = sanitizePrefs({ runShellEnabled: false, runShellConfirmAll: true, runShellOff: ['sudo', 'nope', 7, 'sudo'], runShellCustom: [' a ', 'a', '', 5, 'b'] });
    expect(p).toMatchObject({ runShellEnabled: false, runShellConfirmAll: true, runShellOff: ['sudo'], runShellCustom: ['a', 'b'] });
    expect(sanitizePrefs({})).toMatchObject({ runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [] });
  });
});
