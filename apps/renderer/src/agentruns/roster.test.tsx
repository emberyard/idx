import { AGENT_RUNS } from '#config';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, OrchBoard, OrchRow } from '../host/rpc';
import { StatusLine } from '../composer/StatusLine';
import { BehindMark } from '../sidebar/BehindMark';
import { PanelToggles } from '../shell/PanelToggles';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { WorkTab } from '../info/WorkTab';
import { type RosterEntry, behindTotal, flagOf, hasRosterWork, jobsOf, rosterCounts, rosterLine, tokensByModel, workKeys } from './roster';

const MIN = 60_000;
const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;

describe('IDX-1574 the count (pure)', () => {
  const e = (state: RosterEntry['state'], flag: RosterEntry['flag'] = null) => ({ state, flag });
  it('running = working + needs you + queued; Stuck and Failing are marks on working ones; finished are apart', () => {
    const c = rosterCounts([e('working'), e('working', 'stuck'), e('working', 'failing'), e('needs'), e('queued'), e('done'), e('failed'), e('stopped')]);
    expect(c).toEqual({ total: 8, running: 5, working: 1, needs: 1, queued: 1, stuck: 1, failing: 1, finished: 3, helpers: 5, jobs: 0, failed: 1 });
    // IDX-1599: one line: helpers working, what needs you, background jobs. A zero part is left out.
    expect(rosterLine(c)).toBe('5 helpers working · 1 needs you · 1 failed');
    expect(rosterLine(rosterCounts([e('done'), e('done')]))).toBe('No helpers running · 2 finished');
    expect(rosterLine(rosterCounts([e('working')]))).toBe('1 helper working');
    expect(rosterLine(rosterCounts([e('working'), e('working'), e('needs')], 6))).toBe('3 helpers working · 1 needs you · 6 background jobs');
  });
  it('IDX-1599: a helper\'s own jobs are jobs, never added to the helper count; the line hides when nothing runs', () => {
    const bg = { jobs: [{ taskType: 'local_agent' }, { taskType: 'local_bash' }, { taskType: 'local_bash' }], ownRunning: [{ kind: 'agent' }, { kind: 'job' }] };
    expect(jobsOf(bg)).toBe(3); // the helper (local_agent) and the own agent program are helpers, not jobs
    const c = rosterCounts([e('working')], jobsOf(bg));
    expect(c.helpers).toBe(1);
    expect(c.jobs).toBe(3);
    expect(behindTotal(c)).toBe(4);
    expect(hasRosterWork(rosterCounts([e('done')], 0))).toBe(false);
    expect(hasRosterWork(rosterCounts([], 1))).toBe(true);
  });
  it('a finished agent is never Stuck or Failing; silence for the Supervisor default marks Stuck; failed steps mark Failing', () => {
    expect(flagOf(false, 9, 0, NOW)).toBeNull();
    expect(flagOf(true, 0, NOW - 11 * MIN, NOW)).toBe('stuck');
    expect(flagOf(true, 0, NOW - 2 * MIN, NOW)).toBeNull();
    expect(flagOf(true, 3, NOW, NOW)).toBe('failing');
    expect(flagOf(true, 0, null, NOW)).toBeNull(); // no reported activity: unknown, not stuck
  });
  it('reads a ticket key and a pull request only from what the text says', () => {
    expect(workKeys('Fix IDX-1580 (see PR #1349)')).toEqual({ ticket: 'IDX-1580', pr: { number: 1349, url: null } });
    expect(workKeys('done https://github.com/acme/app/pull/77 for ABC-12')).toEqual({ ticket: 'ABC-12', pr: { number: 77, url: 'https://github.com/acme/app/pull/77' } });
    expect(workKeys('encode as UTF-8 and SHA-256')).toEqual({ ticket: null, pr: null });
    expect(workKeys('nothing here')).toEqual({ ticket: null, pr: null });
  });
  it('tokens by model add only what was reported; an agent that reported none adds nothing, never 0', () => {
    const t = (model: string | null, tin: number | null, tout: number | null, total: number | null) => ({ model, tokensIn: tin, tokensOut: tout, tokensTotal: total }) as RosterEntry;
    const groups = tokensByModel([t('a', 100, 10, null), t('a', 50, 5, null), t('b', null, null, 70), t(null, null, null, null)], (x) => x.model ?? 'unknown');
    expect(groups).toEqual([{ label: 'a', tokensIn: 150, tokensOut: 15, unsplit: 0 }, { label: 'b', tokensIn: 0, tokensOut: 0, unsplit: 70 }]);
  });
});

// A chat whose reply started 2 agents (1 working, 1 finished) and that leads 4 workers (working, queued, needs you, done).
const reply = (): Message[] => [
  makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }),
  makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [
    { type: 'tool_use', id: 'w', name: 'Agent', input: { description: 'Read IDX-1580 notes', subagent_type: 'Explore', prompt: 'p', model: 'sonnet' } },
    { type: 'tool_use', id: 'd', name: 'Agent', input: { description: 'Old job', subagent_type: 'Explore', prompt: 'p' } },
  ] as never }),
  makeMessage({ id: 'task:w', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-w', toolUseId: 'w', taskType: 'local_agent', description: 'Read IDX-1580 notes', status: 'running', background: true, startedAt: NOW - 5 * MIN, tokens: 4000, toolUses: 6 }] }),
  makeMessage({ id: 'task:d', role: 'system', ts: 3, parts: [{ type: 'task', taskId: 'k-d', toolUseId: 'd', taskType: 'local_agent', description: 'Old job', status: 'completed', background: true, startedAt: NOW - 9 * MIN, endedAt: NOW - 8 * MIN }] }),
];
const worker = (n: number, state: OrchRow['state'], patch: Partial<OrchRow> = {}): OrchRow => ({
  childId: U(n), mainId: 's1', task: `Worker ${n}`, cli: 'claude', profileId: 'acc1', model: null, state, createdAt: NOW - n * 1000, startedAt: NOW - 3 * MIN, finishedAt: state === 'done' ? NOW : null, lastLine: '', ...patch,
});
const board = (rows: OrchRow[]): OrchBoard => ({ mainId: 's1', perMain: 4, rows, tokens: null, leadOn: true, via: 'tools', cannot: null, child: false });
const st = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov', profileId: 'acc1' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude' })],
  messages: { s1: reply().map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: true, tab: 'files' as const },
};

describe('IDX-1574 one count for the panel, its tab, the chat header button and the line under the chat', () => {
  it('say the same number and the same words for a mixed chat', async () => {
    const rows = [worker(1, 'working', { doing: 'Running tests', model: 'model-x', effort: 'high', tokensIn: 188_000, tokensOut: 21_000, steps: 14, lastActivityAt: NOW - 20_000 }), worker(2, 'queued', { startedAt: null }), worker(3, 'needs_you'), worker(4, 'done')];
    const client = createFakeHost({ 'orchestration.board': () => board(rows) });
    renderWithIdx(<><PanelToggles /><StatusLine sessionId="s1" /><WorkTab sessionId="s1" projectId="p1" /></>, { client, state: st as never });
    // running: 1 reply agent + working + queued + needs you = 4; finished: 1 reply agent + 1 worker.
    await waitFor(() => expect(screen.getAllByTestId('worker-row').length).toBeGreaterThan(0));
    const line = screen.getByTestId('status-line');
    const head = document.querySelector('[data-info-background] [data-roster-line]')!.textContent;
    expect(head).toBe('4 helpers working · 1 needs you');
    expect(line.querySelector('[data-roster-line]')!.textContent).toBe(head);
    expect(line).toHaveAttribute('aria-label', head!);
    // IDX-1570: no running count on a header button; the same number is the pane's tab and the line under the chat.
    expect(screen.queryByRole('button', { name: /^Agents/ })).toBeNull();
    expect(document.querySelector('[data-info-background]')).toHaveAttribute('data-helpers', '4');
  });

  it('a row says the model, effort, account, step, steps, tokens in and out, time, last activity, and Not reported for what is unknown', async () => {
    const rows = [worker(1, 'working', { doing: 'Running tests', model: 'model-x', effort: 'high', tokensIn: 188_000, tokensOut: 21_000, steps: 14, lastActivityAt: NOW - 20_000 }), worker(2, 'working')];
    const client = createFakeHost({ 'orchestration.board': () => board(rows) });
    renderWithIdx(<WorkTab sessionId="s1" projectId="p1" />, { client, state: st as never });
    await waitFor(() => expect(screen.getAllByTestId('worker-row')).toHaveLength(2));
    const known = document.querySelector(`[data-roster-row="${U(1)}"]`)!;
    expect(known.querySelector('[data-roster-identity]')!.textContent).toMatch(/· High · Main$/);
    expect(known.querySelector('[data-run-line]')).toHaveTextContent('Running · Running tests');
    expect(known.querySelector('[data-roster-steps]')).toHaveTextContent('14 steps done');
    expect(known.querySelector('[data-roster-tokens]')).toHaveTextContent('188k in · 21k out');
    expect(known.querySelector('[data-roster-ran]')).toHaveTextContent(/^3m$/);
    expect(known.querySelector('[data-roster-last]')).toHaveTextContent(/^Last activity 2\ds$/);
    const unknown = document.querySelector(`[data-roster-row="${U(2)}"]`)!;
    expect(unknown.querySelector('[data-roster-identity]')).toHaveTextContent(AGENT_RUNS.panel.modelNotReported);
    expect(unknown.querySelector('[data-roster-steps]')).toHaveTextContent(AGENT_RUNS.panel.stepsNone);
    expect(unknown.querySelector('[data-roster-tokens]')).toHaveTextContent('Not reported in · Not reported out');
    expect(unknown.querySelector('[data-roster-last]')).toHaveTextContent(AGENT_RUNS.panel.lastActivityNone);
    expect(unknown.textContent).not.toMatch(/\b0 steps|\b0 in\b/);
    // The sub-agent run: the model its call named, its ticket from its own words.
    const run = document.querySelector('[data-roster-row="w"]')!;
    expect(run.querySelector('[data-roster-identity]')!.textContent).toMatch(/Sonnet/i);
    // Its facts and keys (steps, tokens, ticket) are in its detail, open in place under the row.
    fireEvent.click(run.querySelector('[data-run-row]')!);
    expect(document.querySelector('[data-work-detail="w"] [data-roster-ticket]')).toHaveTextContent('IDX-1580');
    expect(document.querySelector('[data-roster-tokens-line]')!.textContent).toContain('188k / 21k');
  });

  it('marks a stuck worker and a failing worker in red words, and keeps both in the running count', async () => {
    const rows = [worker(1, 'stuck', { lastActivityAt: NOW - 11 * MIN }), worker(2, 'working', { failedRun: 3 })];
    const client = createFakeHost({ 'orchestration.board': () => board(rows) });
    renderWithIdx(<WorkTab sessionId="s1" projectId="p1" />, { client, state: st as never });
    await waitFor(() => expect(document.querySelector('[data-roster-mark="stuck"]')).not.toBeNull());
    expect(document.querySelector('[data-roster-mark="stuck"]')).toHaveTextContent('Stuck');
    expect(document.querySelector('[data-roster-mark="failing"]')).toHaveTextContent('3 steps failed');
    expect(document.querySelector('[data-roster-mark="stuck"]')!.className).toContain('text-danger-text');
    expect(document.querySelector('[data-info-background]')).toHaveTextContent('3 helpers working');
  });
});

describe('IDX-1599 the status line, the panel header and the sidebar badge agree', () => {
  it('a chat with a helper and two background jobs: 1 helper working, 2 background jobs, badge and header say 3', async () => {
    const jobTask = (n: number) => makeMessage({ id: `job${n}`, role: 'system', ts: 4, parts: [{ type: 'task', taskId: `j${n}`, taskType: 'local_bash', description: `sleep ${n}`, status: 'running', background: true, startedAt: NOW - MIN }] as never });
    const state = { ...st, messages: { s1: [...reply().map((m) => ({ ...m, sessionId: 's1' })), jobTask(1), jobTask(2)].map((m) => ({ ...m, sessionId: 's1' })) } };
    const client = createFakeHost({ 'orchestration.board': () => board([]) });
    renderWithIdx(<><StatusLine sessionId="s1" /><BehindMark sessionId="s1" /><WorkTab sessionId="s1" projectId="p1" /></>, { client, state: state as never });
    await waitFor(() => expect(document.querySelector('[data-info-background]')).not.toBeNull());
    const line = screen.getByTestId('status-line').querySelector('[data-roster-line]')!.textContent;
    // ticket 1796: the jobs moved to the header chip; the line above the box speaks of helpers only, the panel header still has both.
    expect(line).toBe('1 helper working');
    expect(document.querySelector('[data-info-background]')!.textContent).toBe('1 helper working · 2 background jobs');
    expect(document.querySelector('[data-behind-mark]')).toHaveAttribute('data-behind-mark', '3');
  });
  it('nothing runs and nothing needs you: the line is hidden', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([]) });
    renderWithIdx(<StatusLine sessionId="s1" />, { client, state: { ...st, messages: { s1: [] } } as never });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    expect(screen.queryByTestId('status-line')).toBeNull();
  });
});
