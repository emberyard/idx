import { act, screen, waitFor, within } from '@testing-library/react';
import { leadBrief } from '@idx/protocol/lead-brief';
import { describe, expect, it } from 'vitest';
import { LEAD } from '@idx/protocol/config-lead';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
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

  it('an empty board shows no empty line and starts nothing', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([]) });
    view(client);
    await screen.findByTestId('children-board');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    expect(screen.queryByText(LEAD.empty)).toBeNull();
    expect(screen.queryByText(C.summary(0, 0, 0))).toBeNull();
    expect(client.calls.some((c) => c.method === 'orchestration.delegate')).toBe(false);
  });
});

describe('delegate dialog', () => {
  it('Start worker sends the task with the chosen CLI; nothing is sent before the click', async () => {
    const client = createFakeHost({
      'orchestration.board': () => board([]),
      'orchestration.delegate': (p) => ({ status: 'started', row: row(5, { task: p.task }) }),
    });
    const { user } = view(client);
    await user.click(await screen.findByRole('button', { name: LEAD.hand }));
    const dlg = await screen.findByRole('dialog');
    expect(client.calls.some((c) => c.method === 'orchestration.delegate')).toBe(false);
    await user.type(within(dlg).getByPlaceholderText(C.taskPlaceholder), 'Write the tests');
    await user.click(within(dlg).getByRole('combobox', { name: new RegExp(C.cliLabel) }));
    await user.click(await screen.findByRole('option', { name: 'Gemini' }));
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
    await user.click(await screen.findByRole('button', { name: LEAD.hand }));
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
  it('IDX-1329: never draws text written for the agent: the briefing an agent quotes back, the Task label and the instruction line', () => {
    const brief = leadBrief({ messages: [{ role: 'user', text: 'Plan the offline sync' }], instructions: 'IDX working rules: think in parallel.', memory: ['Use pnpm'], memoryCount: 1 });
    const detail = `echo: ${brief}\n\nTask:\nWrite the conflict tests`;
    const part = { type: 'notice' as const, kind: 'info' as const, title: C.cardTitle('Done', 'Write the conflict tests'), detail, linkSessionId: U(9), linkLabel: C.cardOpen, childResult: { childId: U(1), outcome: 'done' as const, cli: 'claude', model: null, filesChanged: 0 } };
    renderWithIdx(<ChildResultRow part={part} sessionId={U(0)} />, { state: state as never });
    const el = document.querySelector('[data-child-result]')!;
    for (const word of [C.cardFrom, 'Treat it as information', 'Goal:', 'Instructions:', 'IDX working rules', 'Project memory', LEAD.memoryPointer, 'Task:']) expect(el.textContent).not.toContain(word);
    expect(el).toHaveTextContent('Write the conflict tests');
    expect(part.detail).toContain(LEAD.memoryPointer); // the stored row, which the agent side reads, is not changed
  });
  it('shows the child\'s own words, says it is from a child, and Open child opens that chat', async () => {
    const part = { type: 'notice' as const, kind: 'info' as const, title: C.cardTitle('Done', 'Write the tests'), detail: 'Added 12 tests.\n\n2 files changed', linkSessionId: U(9), linkLabel: C.cardOpen, childResult: { childId: U(1), outcome: 'done' as const, cli: 'gemini', model: null, filesChanged: 2 } };
    const { user } = renderWithIdx(<ChildResultRow part={part} sessionId={U(0)} />, { state: state as never });
    const el = document.querySelector('[data-child-result]')!;
    expect(el).toHaveTextContent('Added 12 tests.');
    expect(el).not.toHaveTextContent(C.cardFrom); // IDX-1329: written for the lead agent, not drawn for the person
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

describe('summary card: where the work is and Bring changes in (IDX-1286)', () => {
  const result = (extra: object = {}) => ({ childId: U(1), outcome: 'done' as const, cli: 'claude', model: null, filesChanged: 2, branch: 'idx/6258635679a7', files: ['hello-1.txt', 'src/a.ts'], ...extra });
  const part = (childResult: ReturnType<typeof result>) => ({ type: 'notice' as const, kind: 'info' as const, title: C.cardTitle('Done', 'Write the files'), detail: 'Wrote both.', linkSessionId: U(9), linkLabel: C.cardOpen, childResult });

  it('names the files, the branch and two quiet actions; Bring changes in asks the host, then says what came in and goes away', async () => {
    const client = createFakeHost({
      'orchestration.collect': () => row(1, { state: 'done' }),
      'orchestration.bringIn': () => ({ ok: true as const, branch: 'idx/6258635679a7', files: ['hello-1.txt', 'src/a.ts'], alreadyIn: false, copyRemoved: true, message: 'Brought in 2 files.' }),
    });
    const { user } = renderWithIdx(<ChildResultRow part={part(result())} sessionId={U(0)} />, { client, state: state as never });
    const el = document.querySelector('[data-child-result]')!;
    expect(el.querySelector('[data-child-files]')).toHaveTextContent(`${C.cardFiles(2)}: hello-1.txt, src/a.ts`);
    expect(el.querySelector('[data-child-files]')).toHaveTextContent(C.cardBranch('idx/6258635679a7'));
    expect(screen.getByRole('button', { name: C.cardOpen })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.cardBring }));
    expect(client.calls.find((c) => c.method === 'orchestration.bringIn')?.params).toEqual({ childId: U(1) });
    await waitFor(() => expect(el.querySelector('[data-child-files]')).toHaveTextContent(C.cardBrought(2)));
    expect(screen.queryByRole('button', { name: C.cardBring })).toBeNull();
  });

  it('a conflict leaves the button, names the files in plain words and shows nothing as brought in', async () => {
    const client = createFakeHost({
      'orchestration.collect': () => row(1, { state: 'done' }),
      'orchestration.bringIn': () => ({ ok: false as const, reason: 'conflict' as const, files: ['a.txt'], message: 'These files conflict: a.txt. Nothing was changed.' }),
    });
    const { user } = renderWithIdx(<ChildResultRow part={part(result())} sessionId={U(0)} />, { client, state: state as never });
    await user.click(screen.getByRole('button', { name: C.cardBring }));
    expect(await screen.findByRole('alert')).toHaveTextContent('These files conflict: a.txt.');
    expect(screen.getByRole('button', { name: C.cardBring })).toBeEnabled();
    expect(screen.queryByRole('button', { name: WORKTREE_TASK.bring.applyUnsaved })).toBeNull();
    expect(screen.getByRole('alert').className).toContain('text-error-foreground');
  });

  it('a protected branch offers to apply the changes unsaved, and the second click sends that', async () => {
    let n = 0;
    const client = createFakeHost({
      'orchestration.collect': () => row(1, { state: 'done' }),
      'orchestration.bringIn': () => {
        n += 1;
        if (n === 1) return { ok: false as const, reason: 'protected' as const, files: ['b.txt'], message: 'main is a protected branch, so nothing was committed there.', offerUncommitted: true };
        return { ok: true as const, branch: 'idx/6258635679a7', files: ['b.txt'], alreadyIn: false, copyRemoved: true, uncommitted: true, message: 'Applied.' };
      },
    });
    const { user } = renderWithIdx(<ChildResultRow part={part(result())} sessionId={U(0)} />, { client, state: state as never });
    await user.click(screen.getByRole('button', { name: C.cardBring }));
    expect(client.calls.find((c) => c.method === 'orchestration.bringIn')?.params).toEqual({ childId: U(1) });
    const alert = await screen.findByRole('alert');
    expect(alert.className).toContain('text-attn-text');
    await user.click(screen.getByRole('button', { name: WORKTREE_TASK.bring.applyUnsaved }));
    expect(client.calls.filter((c) => c.method === 'orchestration.bringIn').map((c) => c.params)).toEqual([
      { childId: U(1) },
      { childId: U(1), asUncommitted: true },
    ]);
  });

  it('already brought in (the host says so on open): no button; a worker with no changes: "No files changed" and no button', async () => {
    const done = row(1, { state: 'done', result: { outcome: 'done', text: '', filesChanged: 2, finishedAt: 1, branch: 'idx/x', broughtIn: { at: 2, files: ['a'], copyRemoved: true } } });
    renderWithIdx(<ChildResultRow part={part(result())} sessionId={U(0)} />, { client: createFakeHost({ 'orchestration.collect': () => done }), state: state as never });
    await waitFor(() => expect(screen.queryByRole('button', { name: C.cardBring })).toBeNull());
    expect(document.querySelector('[data-child-files]')).toHaveTextContent(C.cardBrought(1));
    document.body.innerHTML = '';
    renderWithIdx(<ChildResultRow part={part(result({ filesChanged: 0, files: [], branch: undefined }))} sessionId={U(0)} />, { client: createFakeHost(), state: state as never });
    expect(document.querySelector('[data-child-files]')).toHaveTextContent(C.cardFilesNone);
    expect(screen.queryByRole('button', { name: C.cardBring })).toBeNull();
  });
});
