import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { INTEL_POINTERS } from '#config';
import type { HostSettings, IntelFilePlan, IntelPreview } from '@idx/protocol/schemas';
import { makeProject } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { IntelSettings } from './IntelSettings';

const U = INTEL_POINTERS.ui;
const file = (over: Partial<IntelFilePlan> = {}): IntelFilePlan => ({ where: 'project', path: 'AGENTS.md', action: 'create', removed: [], added: ['<!-- app-context:begin -->', '- Project overview: `README.md`', '<!-- app-context:end -->'], tokens: 12, ...over });

function host(initial: Partial<HostSettings> = {}, plan: Partial<IntelPreview> = {}) {
  let settings: HostSettings = { sandboxCleanupDays: 0, ...initial };
  const client = createFakeHost({
    'settings.get': () => structuredClone(settings),
    'settings.set': (p) => { settings = { ...settings, ...p }; return structuredClone(settings); },
    'intel.preview': (p) => ({ projectId: p.projectId, name: 'site', files: [file(), file({ where: 'data', path: '/data/intel/root.json', added: ['{}'], tokens: 3 })], blocked: false, ...plan }),
    'intel.apply': (p) => { settings = { ...settings, intelFiles: { ...(settings.intelFiles ?? {}), [p.projectId]: { file: 'AGENTS.md', created: true, at: 1 } } }; return { projectId: p.projectId, name: 'site', files: [], blocked: false }; },
    'intel.remove': (p) => { const rest = { ...(settings.intelFiles ?? {}) }; if (p.projectId) delete rest[p.projectId]; else for (const k of Object.keys(rest)) delete rest[k]; settings = { ...settings, intelFiles: rest }; return { projects: ['site'], notes: [] }; },
  });
  return { client, get: () => settings };
}
const state = { projects: { p1: makeProject({ id: 'p1', name: 'site' }) } };
const calls = (c: ReturnType<typeof host>['client'], m: string) => c.calls.filter((x) => x.method === m).map((x) => x.params);

describe('Settings > Shared context (ticket 487)', () => {
  it('is off by default: the switch is unchecked and no project can be previewed or written', async () => {
    const h = host();
    renderWithIdx(<IntelSettings />, { client: h.client, state });
    const box = await screen.findByRole('switch', { name: INTEL_POINTERS.masterLabel });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).not.toBeChecked();
    expect(screen.queryByRole('button', { name: `${U.previewButton}: site` })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Context pointers: more' })).toBeNull();
    expect(document.querySelectorAll('[data-setting-key="intelFilesEnabled"]')).toHaveLength(1);
    expect(calls(h.client, 'intel.apply')).toEqual([]);
  });

  it('turning the switch on writes only the flag, nothing else', async () => {
    const h = host();
    const { user } = renderWithIdx(<IntelSettings />, { client: h.client, state });
    const box = await screen.findByRole('switch', { name: INTEL_POINTERS.masterLabel });
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(box);
    await waitFor(() => expect(calls(h.client, 'settings.set')).toEqual([{ intelFilesEnabled: true }]));
    expect(calls(h.client, 'intel.apply')).toEqual([]);
  });

  it('shows exactly what will be written, and writes only after Write', async () => {
    const h = host({ intelFilesEnabled: true });
    const { user } = renderWithIdx(<IntelSettings />, { client: h.client, state });
    const open = await screen.findByRole('button', { name: `${U.previewButton}: site` });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('AGENTS.md')).toBeInTheDocument();
    expect(within(dlg).getByText('/data/intel/root.json')).toBeInTheDocument();
    expect(within(dlg).getByText('+ - Project overview: `README.md`')).toBeInTheDocument();
    expect(within(dlg).getByText(U.tokens(12))).toBeInTheDocument();
    expect(calls(h.client, 'intel.apply')).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: U.writeButton }));
    await waitFor(() => expect(calls(h.client, 'intel.apply')).toEqual([{ projectId: 'p1' }]));
    expect(await screen.findByRole('button', { name: 'site: more' })).toBeInTheDocument();
  });

  it('Cancel in the preview writes nothing; a blocked project cannot be written', async () => {
    const h = host({ intelFilesEnabled: true }, { blocked: true, files: [file({ action: 'blocked', reason: 'AGENTS.md is a link', added: [], tokens: 0 })] });
    const { user } = renderWithIdx(<IntelSettings />, { client: h.client, state });
    const open = await screen.findByRole('button', { name: `${U.previewButton}: site` });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('AGENTS.md is a link')).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: U.writeButton })).toBeDisabled();
    await user.click(within(dlg).getByRole('button', { name: U.cancel }));
    expect(calls(h.client, 'intel.apply')).toEqual([]);
  });

  it('Remove is one click plus a confirm and removes that project only', async () => {
    const h = host({ intelFilesEnabled: true, intelFiles: { p1: { file: 'AGENTS.md', created: false, at: 1 } } });
    const { user } = renderWithIdx(<IntelSettings />, { client: h.client, state });
    expect(await screen.findByText(U.writtenAppended)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'site: more' }));
    await user.click(await screen.findByRole('menuitem', { name: U.removeButton }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: U.removeButton }));
    await waitFor(() => expect(calls(h.client, 'intel.remove')).toEqual([{ projectId: 'p1' }]));
  });

  it('Reset removes everything the app added and turns the switch off', async () => {
    const h = host({ intelFilesEnabled: true, intelFiles: { p1: { file: 'AGENTS.md', created: true, at: 1 } } });
    const { user } = renderWithIdx(<IntelSettings />, { client: h.client, state });
    await screen.findByText(U.writtenCreated);
    await user.click(screen.getByRole('button', { name: 'Context pointers: more' }));
    await user.click(await screen.findByRole('menuitem', { name: U.resetButton }));
    const dlg = await screen.findByRole('dialog');
    expect(calls(h.client, 'intel.remove')).toEqual([]);
    expect(within(dlg).getByText(U.resetIntro(1))).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: U.resetButton }));
    await waitFor(() => expect(h.get().intelFilesEnabled).toBe(false));
    expect(calls(h.client, 'intel.remove')).toEqual([{}]);
    expect(h.get().intelFiles).toEqual({});
  });
});
