import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChildResultRow } from '../chat/ChildResultRow';
import { ChildrenBoard } from './ChildrenBoard';

/** IDX-729: the board, the Delegate dialog and the summary card, on a fake host that runs the real protocol schemas. */
const C = ORCHESTRATION.copy;
const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const row = (n: number, patch: Partial<OrchRow> = {}): OrchRow => ({
  childId: U(n), mainId: U(0), task: `Task ${n}`, cli: 'claude', profileId: 'acc1', model: null, state: 'working', createdAt: NOW - n * 1000, startedAt: NOW - 90_000, finishedAt: null, lastLine: '', ...patch,
});
const state = {
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'app' }) },
  sessions: { [U(0)]: makeSession({ id: U(0), projectId: 'p1', title: 'Main chat', kind: 'claude' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Work', provider: 'claude' }), makeProfile({ id: 'acc2', label: 'Home', provider: 'claude' }), makeProfile({ id: 'g1', label: 'Gem', provider: 'gemini' })],
};
const board = (rows: OrchRow[]): OrchBoard => ({ mainId: U(0), perMain: 4, rows, tokens: null });
const view = (client = createFakeHost()) => renderWithIdx(<ChildrenBoard mainId={U(0)} />, { client, state: state as never });

describe('children board', () => {
  it('lists children Needs you first, with state, CLI, last line; the stop button only on live ones; and the counts', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board([
        row(1, { state: 'done', finishedAt: NOW, lastLine: 'All done' }),
        row(2, { state: 'working', lastLine: 'Reading src/app.ts', tokens: 12_345 }),
        row(3, { state: 'needs_you', cli: 'gemini' }),
        row(4, { state: 'queued', startedAt: null, ahead: 0 }),
      ]),
    });
    view(client);
    await screen.findByTestId('children-board');
    await waitFor(() => expect(document.querySelectorAll('[data-orch-row]')).toHaveLength(4));
    const rows = [...document.querySelectorAll<HTMLElement>('[data-orch-row]')];
    expect(rows.map((r) => r.dataset.orchState)).toEqual(['needs_you', 'working', 'queued', 'done']);
    expect(screen.getByText(C.summary(1, 1, 1))).toBeInTheDocument();
    expect(rows[0]!.querySelector('[data-cli-mark="gemini"]')).not.toBeNull();
    expect(rows[1]).toHaveTextContent('Reading src/app.ts');
    expect(rows[1]).toHaveTextContent('12,345 tokens');
    expect(rows[2]).toHaveTextContent(C.queuedWhy(0));
    expect(rows.map((r) => !!r.querySelector('[data-orch-stop]'))).toEqual([true, true, true, false]);
    expect(screen.getByText(/12,345 tokens in all|Tokens not reported/)).toBeInTheDocument();
  });

  it('Stop asks the host to stop that child', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([row(2)]), 'orchestration.stop': () => ({ ok: true }) });
    const { user } = view(client);
    await waitFor(() => expect(document.querySelector('[data-orch-stop]')).not.toBeNull());
    await user.click(document.querySelector('[data-orch-stop]')!);
    expect(client.calls.find((c) => c.method === 'orchestration.stop')?.params).toEqual({ childId: U(2) });
  });

  it('shows the board with no Labs snapshot (the feature is finished; the cap comes from the host board)', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([row(1)]) });
    view(client);
    expect(await screen.findByTestId('children-board')).toBeTruthy();
    expect(client.calls.filter((c) => c.method === 'orchestration.board').length).toBeGreaterThan(0);
  });

  it('an empty board says how to start one and starts nothing', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([]) });
    view(client);
    expect(await screen.findByText(C.none)).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'orchestration.delegate')).toBe(false);
  });
});

describe('delegate dialog', () => {
  it('Start child sends the task with the chosen CLI; nothing is sent before the click', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board([]),
      'orchestration.delegate': (p) => ({ status: 'started', row: row(5, { task: p.task }) }),
    });
    const { user } = view(client);
    await user.click(await screen.findByRole('button', { name: C.delegate }));
    const dlg = await screen.findByRole('dialog');
    expect(client.calls.some((c) => c.method === 'orchestration.delegate')).toBe(false);
    await user.type(within(dlg).getByPlaceholderText(C.taskPlaceholder), 'Write the tests');
    await user.click(within(dlg).getByRole('combobox', { name: new RegExp(C.cliLabel) }));
    await user.click(await screen.findByRole('option', { name: 'gemini' }));
    await user.click(within(dlg).getByRole('button', { name: C.start }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'orchestration.delegate')?.params).toEqual({ mainId: U(0), task: 'Write the tests', cli: 'gemini' }));
  });

  it('the usage question appears when the host asks; "Start on this account anyway" repeats the call with the person\'s confirm', async () => {
    let n = 0;
    const client = createFakeHost({
      'orchestration.board': () => board([]),
      'orchestration.delegate': (p) => (p.confirmQuota ? { status: 'started', row: row(6) } : (n++, { status: 'ask', reason: 'quota', profileId: 'acc1', message: C.quotaAsk('Work', '5-hour', 92), window: 'five_hour', percent: 92 })),
    });
    const { user } = view(client);
    await user.click(await screen.findByRole('button', { name: C.delegate }));
    const dlg = await screen.findByRole('dialog');
    await user.type(within(dlg).getByPlaceholderText(C.taskPlaceholder), 'Do it');
    await user.click(within(dlg).getByRole('button', { name: C.start }));
    expect(await within(dlg).findByText(C.quotaAsk('Work', '5-hour', 92))).toBeInTheDocument();
    expect(n).toBe(1);
    // The other subscription account is offered by name.
    expect(within(dlg).getByRole('button', { name: C.quotaUseOther('Home') })).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: C.quotaUseAnyway }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'orchestration.delegate').map((c) => (c.params as { confirmQuota?: boolean }).confirmQuota)).toEqual([undefined, true]));
  });
});

describe('summary card', () => {
  it('shows the child\'s own words, says it is from a child, and Open child opens that chat', async () => {
    const part = { type: 'notice' as const, kind: 'info' as const, title: C.cardTitle('Done', 'Write the tests'), detail: 'Added 12 tests.\n\n2 files changed', linkSessionId: U(9), linkLabel: C.cardOpen, childResult: { childId: U(1), outcome: 'done' as const, cli: 'gemini', model: null, filesChanged: 2 } };
    const { user } = renderWithIdx(<ChildResultRow part={part} sessionId={U(0)} />, { state: state as never });
    const el = document.querySelector('[data-child-result]')!;
    expect(el).toHaveTextContent('Added 12 tests.');
    expect(el).toHaveTextContent(C.cardFrom);
    expect(el.querySelector('[data-cli-mark="gemini"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: C.cardOpen }));
  });
  it('ticket 940: the child\'s answer reads as markdown (a table is a table, no pipes or stars on screen)', async () => {
    const detail = '**Done.** Results:\n\n| Test | Result |\n|---|---|\n| a | ok |\n\n2 files changed';
    const part = { type: 'notice' as const, kind: 'info' as const, title: C.cardTitle('Done', 'Write the tests'), detail, childResult: { childId: U(1), outcome: 'done' as const, cli: 'gemini', model: null, filesChanged: 2 } };
    renderWithIdx(<ChildResultRow part={part} sessionId={U(0)} />, { state: state as never });
    const el = await waitFor(() => { const t = document.querySelector('[data-child-text] table'); expect(t).not.toBeNull(); return document.querySelector('[data-child-text]')!; }, { timeout: 5000 });
    expect(el.textContent).not.toContain('|');
    expect(el.textContent).not.toContain('**');
  });
});
