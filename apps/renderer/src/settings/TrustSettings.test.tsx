import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { AllowRules, MacGuide, PermissionsIntro, ProjectTrustDialog, TrustEffects, useTrustDialog } from './TrustSettings';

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
  it('asks the host to trust the folder when the project is not on Careful, once', async () => {
    usePrefs.getState().update({ defaultMode: 'accept-edits' });
    const { client } = renderWithIdx(<TrustEffects />, { state });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'trust.folder')).toHaveLength(1));
    expect(client.calls.find((c) => c.method === 'trust.folder')?.params).toEqual({ projectId: 'p1' });
  });
  it('does nothing on Careful', async () => {
    usePrefs.getState().update({ defaultMode: 'ask' });
    const { client } = renderWithIdx(<TrustEffects />, { state });
    await act(async () => {});
    expect(client.calls.some((c) => c.method === 'trust.folder')).toBe(false);
  });
});

describe('macOS guide', () => {
  it('shows the Full Disk Access state and opens only the fixed pane', async () => {
    const client = createFakeHost({ 'permissions.macos': () => ({ platform: 'darwin', fullDisk: 'denied' }) });
    const { user } = renderWithIdx(<MacGuide />, { client });
    expect(await screen.findByText(/Full Disk Access is off/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Full Disk Access' }));
    expect(client.calls.at(-1)).toEqual({ method: 'permissions.openPane', params: { pane: 'fullDisk' } });
  });
  it('the first-run screen shows only when access is known to be off, and Skip is remembered', async () => {
    const client = createFakeHost({ 'permissions.macos': () => ({ platform: 'darwin', fullDisk: 'denied' }) });
    const { user } = renderWithIdx(<PermissionsIntro />, { client });
    const dlg = await screen.findByRole('dialog', { name: 'Fewer macOS prompts' });
    await user.click(within(dlg).getByRole('button', { name: 'Skip for now' }));
    expect(usePrefs.getState().permissionsIntroSeen).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('stays away when access is on or unknown', async () => {
    const { client } = renderWithIdx(<PermissionsIntro />, {});
    await act(async () => {});
    expect(client.calls.some((c) => c.method === 'permissions.macos')).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Project Trust dialog', () => {
  it('sets a level for the project, confirms Full access once, and can follow Settings again', async () => {
    const { user } = renderWithIdx(<ProjectTrustDialog />, { state: { projects: { p1: makeProject({ id: 'p1', name: 'api' }) } } });
    act(() => useTrustDialog.getState().open('p1'));
    await user.click(await screen.findByRole('tab', { name: 'Careful' }));
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'careful' });
    await user.click(screen.getByRole('tab', { name: 'Full access' }));
    await user.click(within(screen.getByRole('dialog', { name: /Turn on Full access/ })).getByRole('button', { name: 'Turn on' }));
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'full' });
    await user.click(screen.getByRole('button', { name: 'Follow Settings' }));
    expect(usePrefs.getState().trustByProject).toEqual({});
  });
});
