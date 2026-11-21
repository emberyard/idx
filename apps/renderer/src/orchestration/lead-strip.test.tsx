import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LEAD } from '@idx/protocol/config-lead';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { LeadStrip, WorkerRows } from './LeadStrip';

const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const row = (n: number, patch: Partial<OrchRow> = {}): OrchRow => ({
  childId: U(n), mainId: U(0), task: `Task ${n}`, cli: 'claude', profileId: 'acc1', model: null, state: 'working', createdAt: NOW - n * 1000, startedAt: NOW - 90_000, finishedAt: null, lastLine: '', ...patch,
});
const state = {
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'app' }) },
  sessions: { [U(0)]: makeSession({ id: U(0), projectId: 'p1', title: 'Main', kind: 'claude' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Work', provider: 'claude' })],
};
const board = (patch: Partial<OrchBoard> = {}): OrchBoard => ({ mainId: U(0), perMain: 4, rows: [], tokens: null, leadOn: true, via: 'tools', cannot: null, child: false, ...patch });

describe('lead strip', () => {
  it('shows the switch and Hand, and no cannot sentence, when the agent can start workers itself', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board() });
    renderWithIdx(<LeadStrip sessionId={U(0)} />, { client, state: state as never });
    expect(await screen.findByTestId('lead-strip')).toHaveAttribute('data-lead-on', 'on');
    expect(screen.getByRole('switch', { name: LEAD.switchLabel })).toBeChecked();
    expect(screen.getByTestId('lead-hand')).toBeEnabled();
    expect(screen.queryByTestId('lead-cannot')).toBeNull();
    expect(screen.getByText(LEAD.empty)).toBeInTheDocument();
  });

  it('says why Codex cannot start workers, and Hand is off while the switch is off', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board({ leadOn: false, via: 'hand', cannot: LEAD.cannotCodex }),
      'orchestration.setLead': (p) => ({ on: (p as { on: boolean }).on }),
    });
    const { user } = renderWithIdx(<LeadStrip sessionId={U(0)} />, { client, state: state as never });
    expect(await screen.findByTestId('lead-cannot')).toHaveTextContent(LEAD.cannotCodex);
    expect(screen.getByText(LEAD.switchOff)).toBeInTheDocument();
    expect(screen.getByTestId('lead-hand')).toBeDisabled();
    await user.click(screen.getByRole('switch', { name: LEAD.switchLabel }));
    expect(client.calls.find((c) => c.method === 'orchestration.setLead')?.params).toEqual({ mainId: U(0), on: true });
  });

  it('steers, stops, re-runs and brings in from the row', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board({ rows: [
        row(1, { state: 'working', doing: 'Reading src/a.ts', sessionId: U(1) }),
        row(2, { state: 'done', finishedAt: NOW, sessionId: U(2), result: { outcome: 'done', text: 'ok', filesChanged: 1, finishedAt: NOW, branch: 'idx/a' } }),
      ] }),
      'orchestration.note': () => ({ ok: true as const }),
      'orchestration.stop': () => ({ ok: true as const }),
      'orchestration.stopAll': () => ({ ok: true as const }),
      'orchestration.rerun': () => ({ status: 'started' as const, row: row(3) }),
      'orchestration.bringIn': () => ({ ok: true as const, branch: 'idx/a', files: ['a.ts'], alreadyIn: false, copyRemoved: true, message: 'Brought in 1 file.' }),
    });
    const { user } = renderWithIdx(<LeadStrip sessionId={U(0)} />, { client, state: state as never });
    expect(await screen.findByText('Reading src/a.ts')).toBeInTheDocument();
    const working = document.querySelector('[data-worker-row="' + U(1) + '"]')!;
    await user.click(working.querySelector('[data-worker-steer]')!);
    await user.type(screen.getByPlaceholderText(LEAD.notePlaceholder), 'check the edge');
    await user.click(screen.getByRole('button', { name: LEAD.sendNote }));
    expect(client.calls.find((c) => c.method === 'orchestration.note')?.params).toEqual({ childId: U(1), text: 'check the edge' });
    await user.click(document.querySelector('[data-worker-stop]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.stop')?.params).toEqual({ childId: U(1) });
    await user.click(document.querySelector('[data-worker-stop-all]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.stopAll')?.params).toEqual({ mainId: U(0) });
    await user.click(document.querySelector('[data-worker-rerun]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.rerun')?.params).toEqual({ childId: U(2) });
    await user.click(document.querySelector('[data-worker-bring]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.bringIn')?.params).toEqual({ childId: U(2) });
  });

  it('hides on a worker chat, and the Agents list shows the same rows once the board loads', async () => {
    const hidden = createFakeHost({ 'orchestration.board': () => board({ child: true, rows: [row(1)] }) });
    const { unmount } = renderWithIdx(<LeadStrip sessionId={U(0)} />, { client: hidden, state: state as never });
    await waitFor(() => expect(hidden.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    expect(screen.queryByTestId('lead-strip')).toBeNull();
    unmount();
    const client = createFakeHost({ 'orchestration.board': () => board({ rows: [row(1, { doing: 'Editing b.ts' })] }) });
    renderWithIdx(<WorkerRows sessionId={U(0)} />, { client, state: state as never });
    expect(await screen.findByTestId('lead-workers')).toHaveTextContent('Editing b.ts');
  });
});
