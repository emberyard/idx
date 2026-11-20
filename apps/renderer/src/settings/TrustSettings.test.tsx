import { DANGER_DIALOGS } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { AllowRules, ProjectTrustDialog, TrustEffects, TrustLevelRow, useTrustDialog } from './TrustSettings';

describe('Always allowed rules (ticket 169)', () => {
  it('lists the rules per project and removes one', async () => {
    let rules = [{ projectId: 'p1', projectName: 'api', rule: 'Bash(npm test:*)' }, { projectId: 'p1', projectName: 'api', rule: 'Edit' }];
    const client = createFakeHost({
      'trust.rules': () => ({ rules }),
      'trust.removeRule': (p) => { rules = rules.filter((r) => r.rule !== p.rule); return { removed: true }; },
    });
    const { user } = renderWithIdx(<AllowRules />, { client });
    expect(await screen.findByText('Bash(npm test:*)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove rule Edit in api' }));
    await waitFor(() => expect(screen.queryByText('Edit')).toBeNull());
    expect(client.calls.find((c) => c.method === 'trust.removeRule')?.params).toEqual({ projectId: 'p1', rule: 'Edit' });
  });
});

describe('Pre-trust (ticket 170)', () => {
  const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } };
  it('asks the host what it WOULD change when the project is not on Careful, once; it never asks the host to write', async () => {
    usePrefs.getState().update({ defaultMode: 'accept-edits' });
    const { client } = renderWithIdx(<TrustEffects />, { state });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'otherFiles.ask')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'otherFiles.ask')?.params).toEqual({ projectId: 'p1' });
    expect(client.calls.some((c) => c.method === 'otherFiles.decide')).toBe(false);
  });
  it('does nothing on Careful', async () => {
    usePrefs.getState().update({ defaultMode: 'ask' });
    const { client } = renderWithIdx(<TrustEffects />, { state });
    await act(async () => {});
    expect(client.calls.some((c) => c.method.startsWith('otherFiles.'))).toBe(false);
  });
});

describe('Project Trust dialog', () => {
  it('sets a level for the project, confirms Full access once, and can follow Settings again', async () => {
    const { user } = renderWithIdx(<ProjectTrustDialog />, { state: { projects: { p1: makeProject({ id: 'p1', name: 'api' }) } } });
    act(() => useTrustDialog.getState().open('p1'));
    await user.click(await screen.findByRole('tab', { name: 'Ask first' }));
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'careful' });
    await user.click(screen.getByRole('tab', { name: 'Run without asking' }));
    await user.click(within(screen.getByRole('dialog', { name: /Turn on Run without asking/ })).getByRole('button', { name: DANGER_DIALOGS.bypass.confirm }));
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'full' });
    await user.click(screen.getByRole('button', { name: 'Follow Settings' }));
    expect(usePrefs.getState().trustByProject).toEqual({});
  });
});

describe('Trust level tabs (ticket 586)', () => {
  it('Bypass shows only a shield before it is picked; picked it is ink with a check (the bypass colour rule)', async () => {
    usePrefs.getState().update({ alwaysBypass: true, alwaysBypassIntroduced: true });
    usePrefs.getState().update({ alwaysBypass: false, rememberModeChoice: false });
    const { user } = renderWithIdx(<TrustLevelRow />);
    const tab = screen.getByRole('tab', { name: 'Run without asking' });
    expect(tab).toHaveAttribute('aria-selected', 'false');
    expect(tab.querySelector('svg')).not.toBeNull();
    expect(tab.className).not.toMatch(/error/);
    expect(tab.className).not.toMatch(/danger/); // the bypass colour rule: Bypass is the same tone as the other trust tabs
    expect(tab.querySelector('[data-tab-check]')).toBeNull();
    // The real choice (Balanced) is the one raised option.
    expect(screen.getByRole('tab', { name: 'Accept edits' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Accept edits' })).toHaveClass('bg-overlay-selected');
    expect(screen.getByRole('tab', { name: 'Accept edits' }).querySelector('[data-tab-check]')).not.toBeNull();
    await user.click(tab);
    const picked = screen.getByRole('tab', { name: 'Run without asking' });
    expect(picked).toHaveAttribute('aria-selected', 'true');
    expect(picked.className).not.toMatch(/danger/);
    expect(picked).toHaveClass('bg-overlay-selected');
    expect(picked.className).not.toMatch(/warning|attn/);
    expect(picked.querySelector('[data-tab-check]')).not.toBeNull();
  });

  it('the backdrop of the Run without asking confirm cancels it and changes nothing', async () => {
    usePrefs.getState().update({ alwaysBypass: false, alwaysBypassIntroduced: false });
    const { user } = renderWithIdx(<TrustLevelRow />);
    await user.click(screen.getByRole('tab', { name: 'Run without asking' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn on Run without asking for every project?' });
    expect(dialog).toHaveAttribute('data-severity', 'danger');
    await user.click(dialog.parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(usePrefs.getState().alwaysBypass).toBe(false);
  });
});
