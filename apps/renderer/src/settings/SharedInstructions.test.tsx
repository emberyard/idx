import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SHARED_INSTRUCTIONS as S } from '@idx/protocol/config-shared-instructions';
import type { SharedCliRow, SharedPreview, SharedScopeView } from '@idx/protocol/schemas';
import { makeProject } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SharedInstructions } from './SharedInstructions';

const C = S.copy;
const row = (over: Partial<SharedCliRow> = {}): SharedCliRow => ({ cli: 'gemini', name: 'Gemini CLI', how: 'block', confidence: 'docs', note: 'Loaded from GEMINI.md.', status: 'not-set-up', file: '/p/GEMINI.md', canApply: true, undoId: null, ...over });
const view = (scope: 'user' | 'project', rows: SharedCliRow[]): SharedScopeView => ({ scope, projectId: scope === 'user' ? null : 'p1', source: { path: '/p/CLAUDE.md', rel: 'CLAUDE.md', tokens: 40 }, problem: null, secrets: [], rows });
const preview: SharedPreview = { cli: 'gemini', name: 'Gemini CLI', scope: 'project', projectId: 'p1', file: '/p/GEMINI.md', action: 'create', removed: [], added: [S.markers.begin, '@./CLAUDE.md', S.markers.end], tokens: 30, blocked: false };
const state = { projects: { p1: makeProject({ id: 'p1', name: 'site' }) }, activeProjectId: 'p1' };
const calls = (c: { calls: Array<{ method: string; params: unknown }> }, m: string) => c.calls.filter((x) => x.method === m).map((x) => x.params);

function host(rows: SharedCliRow[] = [row()]) {
  let current = rows;
  const client = createFakeHost({
    'instructions.status': (p) => view(p.scope, current),
    'instructions.preview': () => preview,
    'instructions.apply': (p) => { current = current.map((r) => (r.cli === p.cli ? { ...r, status: 'in-sync', canApply: false, undoId: 'u1' } : r)); return view(p.scope, current); },
    'otherFiles.undo': () => { current = current.map((r) => ({ ...r, status: 'not-set-up', canApply: true, undoId: null })); return { entries: [] }; },
  });
  return client;
}

describe('Settings > Shared instructions (IDX-736)', () => {
  it('shows the source, one status line per CLI, and writes nothing on open', async () => {
    const client = host([row(), row({ cli: 'grok', name: 'Grok Build', how: 'native', status: 'in-sync', canApply: false, file: null })]);
    const { user } = renderWithIdx(<SharedInstructions />, { client, state });
    await user.click(await screen.findByText('Sources'));
    expect((await screen.findAllByText((t) => t.includes(C.sourceLine('/p/CLAUDE.md', 40)))).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(S.status['not-set-up'])).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(S.status['in-sync'])).length).toBeGreaterThan(0);
    expect(calls(client, 'instructions.apply')).toEqual([]);
    expect(calls(client, 'instructions.preview')).toEqual([]);
  });

  it('previews the exact lines and applies only after Apply', async () => {
    const client = host();
    const { user } = renderWithIdx(<SharedInstructions />, { client, state });
    const open = (await screen.findAllByRole('button', { name: `${C.previewButton}: Gemini CLI (This project)` }))[0]!;
    await user.click(open);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('/p/GEMINI.md')).toBeInTheDocument();
    expect(within(dlg).getByText('+ @./CLAUDE.md')).toBeInTheDocument();
    expect(calls(client, 'instructions.apply')).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: C.applyButton }));
    await waitFor(() => expect(calls(client, 'instructions.apply')).toEqual([{ scope: 'project', projectId: 'p1', cli: 'gemini' }]));
    await user.click(await screen.findByRole('button', { name: 'Gemini CLI (This project): more' }));
    expect(await screen.findByRole('menuitem', { name: C.undoButton })).toBeInTheDocument();
  });

  it('Cancel writes nothing', async () => {
    const client = host();
    const { user } = renderWithIdx(<SharedInstructions />, { client, state });
    await user.click((await screen.findAllByRole('button', { name: new RegExp(`^${C.previewButton}: Gemini CLI`) }))[0]!);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: C.cancel }));
    expect(calls(client, 'instructions.apply')).toEqual([]);
  });

  it('Undo goes through the Files IDX changed list', async () => {
    const client = host([row({ status: 'in-sync', canApply: false, undoId: 'u1' })]);
    const { user } = renderWithIdx(<SharedInstructions />, { client, state });
    await user.click((await screen.findAllByRole('button', { name: /^Gemini CLI \(.*\): more$/ }))[0]!);
    await user.click(await screen.findByRole('menuitem', { name: C.undoButton }));
    await waitFor(() => expect(calls(client, 'otherFiles.undo')).toEqual([{ id: 'u1' }]));
  });

  it('a CLI that is not available in either column is not listed', async () => {
    const client = host([row(), row({ cli: 'cursor', name: 'Cursor', status: 'not-available', canApply: false, reason: 'a file with this name is already there', file: '/p/.cursor/rules/x.mdc' })]);
    renderWithIdx(<SharedInstructions />, { client, state });
    await screen.findAllByText(S.status['not-set-up']);
    expect(document.querySelector('[data-cli-row="gemini"]')).not.toBeNull();
    expect(document.querySelector('[data-cli-row="cursor"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Cursor/ })).toBeNull();
  });

  it('Sources and Details are kit folds, a full control tall, not raw details', async () => {
    renderWithIdx(<SharedInstructions />, { client: host([row()]), state });
    await screen.findByText('Sources');
    expect(document.querySelector('details, summary')).toBeNull();
    for (const name of ['Sources', 'Details']) {
      const toggle = screen.getAllByRole('button', { name }).find((b) => b.hasAttribute('aria-expanded'));
      expect(toggle?.className).toMatch(/\bmin-h-control-sm\b/);
    }
  });

  it('is one line per CLI (IDX-1183 r3)', async () => {
    renderWithIdx(<SharedInstructions />, { client: host([row(), row({ cli: 'grok', name: 'Grok Build', status: 'in-sync', canApply: false })]), state });
    await screen.findAllByText(S.status['in-sync']);
    expect(screen.queryByRole('table')).toBeNull();
    expect(document.querySelectorAll('[data-cli-row]')).toHaveLength(2);
    expect(document.querySelectorAll('select')).toHaveLength(0);
  });
});
