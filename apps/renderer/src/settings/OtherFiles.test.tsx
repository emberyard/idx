import { QUIET_FILES, SETTING_HOMES } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OtherFileAsk, OtherFileChange } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { FilesChanged, OtherFileAskBar, useOtherFileAsks } from './OtherFiles';

const C = QUIET_FILES.copy;
const ask = (cli: 'claude' | 'gemini'): OtherFileAsk => ({
  projectId: 'p1', cli, file: cli === 'claude' ? '/h/.claude.json' : '/h/.gemini/trustedFolders.json',
  before: ['projects › /p › hasTrustDialogAccepted (not set)'], after: ['projects › /p › "hasTrustDialogAccepted": true'],
});
const state = { projects: { p1: makeProject({ id: 'p1', name: 'api' }) } };

beforeEach(() => { useOtherFileAsks.setState({ asks: [], dismissed: new Set(), later: [] }); });

describe('Let Claude read AGENTS.md (IDX-703)', () => {
  const importAsk: OtherFileAsk = { projectId: 'p1', cli: 'claude', kind: 'claude-md-import', file: '/p/CLAUDE.md', before: [], after: ['@AGENTS.md'] };

  it('shows the one-line change; Add the line sends the import kind; no Always button; it does not clash with the trust question', async () => {
    const { user, client } = renderWithIdx(<OtherFileAskBar projectId="p1" />, { state, client: createFakeHost({ 'otherFiles.decide': () => ({ outcome: 'trusted' }) }) });
    act(() => useOtherFileAsks.getState().offer([ask('claude'), importAsk]));
    expect(useOtherFileAsks.getState().asks).toHaveLength(2);
    await user.click(await screen.findByRole('button', { name: C.notNow })); // trust question first: close it
    const dlg = await screen.findByRole('region', { name: C.importAskTitle });
    expect(within(dlg).queryByRole('button', { name: C.always })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: C.showChange }));
    expect(within(dlg).getByText('/p/CLAUDE.md')).toBeInTheDocument();
    expect(within(dlg).getByText(/^\+\s*@AGENTS\.md$/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: C.importAdd }));
    expect(client.calls.find((c) => c.method === 'otherFiles.decide')?.params).toEqual({ projectId: 'p1', cli: 'claude', choice: 'once', kind: 'claude-md-import' });
  });
});

describe('Quiet files: the question (ticket 623, IDX-643 inline)', () => {
  it('sits inline in the chat flow (never fixed or absolute); Show change shows the file and the exact change; Allow once sends that answer, then the next agent is asked', async () => {
    const { user, client } = renderWithIdx(<OtherFileAskBar projectId="p1" />, { state, client: createFakeHost({ 'otherFiles.decide': () => ({ outcome: 'trusted' }) }) });
    act(() => useOtherFileAsks.getState().offer([ask('claude'), ask('gemini')]));
    const dlg = await screen.findByRole('region', { name: C.askTitle('Claude Code') });
    // IDX-643: it covered the Browser tabs and the address bar as a fixed card; now it is part of the page flow.
    for (const el of [dlg, dlg.parentElement!]) expect(el.className).not.toMatch(/(^|\s)(fixed|absolute|sticky)(\s|$)/);
    expect(dlg.querySelector('[data-other-file-diff]')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: C.showChange }));
    expect(within(dlg).getByText('/h/.claude.json')).toBeInTheDocument();
    expect(within(dlg).getByText(/hasTrustDialogAccepted": true/)).toBeInTheDocument();
    // IDX-642: the lines wrap; a sideways scroll hid the changed key behind the long folder path.
    const diff = dlg.querySelector('[data-other-file-diff]');
    expect(diff?.className).toContain('whitespace-pre-wrap');
    expect(diff?.className).not.toContain('overflow-x-auto');
    await user.click(within(dlg).getByRole('button', { name: C.once }));
    expect(client.calls.find((c) => c.method === 'otherFiles.decide')?.params).toEqual({ projectId: 'p1', cli: 'claude', choice: 'once' });
    expect(await screen.findByRole('region', { name: C.askTitle('Gemini CLI') })).toBeInTheDocument();
  });

  it('shows only in a chat of the project it concerns', () => {
    renderWithIdx(<OtherFileAskBar projectId="p2" />, { state });
    act(() => useOtherFileAsks.getState().offer([ask('claude')]));
    expect(screen.queryByRole('region', { name: C.askTitle('Claude Code') })).toBeNull();
  });

  it("Don't and Always send their answers", async () => {
    const { user, client } = renderWithIdx(<OtherFileAskBar projectId="p1" />, { state });
    act(() => useOtherFileAsks.getState().offer([ask('claude'), ask('gemini')]));
    await user.click(await screen.findByRole('button', { name: C.never }));
    await user.click(await screen.findByRole('button', { name: C.always }));
    expect(client.calls.filter((c) => c.method === 'otherFiles.decide').map((c) => (c.params as { choice: string }).choice)).toEqual(['never', 'always']);
  });

  it('is not a modal; Not now writes nothing, does not ask again in the chat, and leaves it answerable in Settings > Files changed', async () => {
    const { user, client } = renderWithIdx(<><OtherFileAskBar projectId="p1" /><FilesChanged /></>, { state });
    act(() => useOtherFileAsks.getState().offer([ask('claude')]));
    const dlg = await screen.findByRole('region', { name: C.askTitle('Claude Code') });
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: C.notNow }));
    await waitFor(() => expect(screen.queryByRole('region', { name: C.askTitle('Claude Code') })).toBeNull());
    act(() => useOtherFileAsks.getState().offer([ask('claude')]));
    expect(screen.queryByRole('region', { name: C.askTitle('Claude Code') })).toBeNull();
    expect(client.calls.some((c) => c.method === 'otherFiles.decide')).toBe(false);
    const pending = document.querySelector('[data-other-file-pending="claude"]') as HTMLElement;
    expect(pending).toHaveTextContent(C.trustMark('Claude Code', 'api'));
    expect(pending).toHaveTextContent('/h/.claude.json');
    await user.click(within(pending).getByRole('button', { name: C.always }));
    expect(client.calls.find((c) => c.method === 'otherFiles.decide')?.params).toEqual({ projectId: 'p1', cli: 'claude', choice: 'always' });
    await waitFor(() => expect(document.querySelector('[data-other-file-pending]')).toBeNull());
  });
});

describe('Settings > Files changed (ticket 623)', () => {
  const entry = (over: Partial<OtherFileChange>): OtherFileChange => ({
    id: 'e1', at: 1, cli: 'claude', kind: 'trust', projectId: 'p1', projectName: 'api', file: '/h/.claude.json', backup: '/d/b', source: 'idx', choice: 'once', undoneAt: null, ...over,
  });
  it('lists changes and earlier ones, and Undo calls the host', async () => {
    let entries = [entry({}), entry({ id: 'e2', source: 'earlier', choice: null, backup: null, cli: 'gemini' })];
    const client = createFakeHost({
      'otherFiles.list': () => ({ entries }),
      'otherFiles.undo': (p) => { entries = entries.map((e) => (e.id === (p as { id: string }).id ? { ...e, undoneAt: 2 } : e)); return { entries }; },
    });
    const { user } = renderWithIdx(<FilesChanged />, { client });
    expect(await screen.findByText(C.trustMark('Claude Code', 'api'))).toBeInTheDocument();
    expect(screen.getByText(C.earlier)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${C.undo}: ${C.trustMark('Claude Code', 'api')}` }));
    expect(client.calls.find((c) => c.method === 'otherFiles.undo')?.params).toEqual({ id: 'e1' });
    expect(await screen.findByText(C.undone)).toBeInTheDocument();
  });
  it('says so when nothing was changed', async () => {
    renderWithIdx(<FilesChanged />);
    expect(await screen.findByText(C.empty)).toBeInTheDocument();
  });
});

describe('IDX-851: Ask before each change', () => {
  it('is off by default; turning it on saves quietFilesAskFirst; the switch itself goes back (no reset icon: a reset would make the app ask less)', async () => {
    const settings: Record<string, unknown> = {};
    const { user, client } = renderWithIdx(<FilesChanged />, { state, client: createFakeHost({
      'otherFiles.list': () => ({ entries: [] }),
      'settings.get': () => ({ sandboxCleanupDays: 14, ...settings }),
      'settings.set': (p: unknown) => { Object.assign(settings, p); return { sandboxCleanupDays: 14, ...settings }; },
    }) });
    const label = (SETTING_HOMES.quietFilesAskFirst as { label: string }).label;
    const sw = await screen.findByRole('switch', { name: label });
    expect(sw).not.toBeChecked();
    expect(QUIET_FILES.askFirstDefault).toBe(false);
    await user.click(sw);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ quietFilesAskFirst: true }));
    expect(document.querySelector('[data-setting-key=quietFilesAskFirst] [data-changed-dot]')).not.toBeNull();
    expect(document.querySelector('[data-setting-key=quietFilesAskFirst] [data-testid=setting-reset]')).toBeNull();
    await user.click(await screen.findByRole('switch', { name: label }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ quietFilesAskFirst: false }));
  });
});
