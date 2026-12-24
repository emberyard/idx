import type { ChatResult } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import type { WaitingChat } from '../store/needsYou';
import { columnsFor, consequence, doneRows, firstSentence, needsKind, quietMs, riskTier, startOfLocalDay, ticketRows, unsavedRows, walkOrder, workingRows } from './inboxModel';

const NOW = Date.now();
const MIN = 60_000;
const P = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', quick: false }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', quick: false }) };
const wait = (o: Partial<WaitingChat>): Pick<WaitingChat, 'requests' | 'cause' | 'attention' | 'sessionId'> => ({ requests: [], cause: 'permission', attention: undefined, sessionId: 's1', ...o });
const result = (o: Partial<ChatResult>): ChatResult => ({
  sessionId: 'd1', projectId: 'p1', replyId: 'r', summaryId: 'sum', spokenSummary: 'Renamed the button. Then checked it.', finishedAt: NOW - MIN, outcome: 'done',
  files: { count: 2, add: 4, del: 1, list: [], diff: true }, workedMs: 1000, steps: 3, ...o,
} as ChatResult);

describe('IDX-1163 Inbox model (pure)', () => {
  it('risk tier follows the phone: held and serious are High, safe is Low, caution and no verdict are Medium', () => {
    expect(riskTier(makePermission({ risk: { level: 'safe', reason: 'x' } }))).toBe('low');
    expect(riskTier(makePermission({ risk: { level: 'caution', reason: 'x' } }))).toBe('medium');
    expect(riskTier(makePermission({}))).toBe('medium');
    expect(riskTier(makePermission({ risk: { level: 'serious', reason: 'x' } }))).toBe('high');
    expect(riskTier(makePermission({ risk: { level: 'safe', reason: 'x' }, held: { reason: 'r', label: 'l', key: 'k' } }))).toBe('high');
    expect(riskTier(makePermission({ input: { command: ['rm', '-rf', '/'].join(' ') } }))).toBe('high');
  });
  it('the consequence is the judge reason, or the Bypass held line', () => {
    expect(consequence(makePermission({ risk: { level: 'caution', reason: 'Changes a file outside the project' } }))).toBe('Changes a file outside the project');
    expect(consequence(makePermission({ held: { reason: 'it deletes', label: 'l', key: 'k' } }))).toMatch(/it deletes/);
    expect(consequence(makePermission({}))).toBeNull();
  });
  it('what a waiting chat asks: tool, edit, one question, several, plan, error, terminal prompt, or a request still loading', () => {
    const none = new Set<string>();
    expect(needsKind(wait({ requests: [makePermission({})] }), none)).toBe('tool');
    expect(needsKind(wait({ requests: [makePermission({ tool: 'Edit', input: { file_path: '/a/b.ts' } })] }), none)).toBe('edit');
    const q = (qs: unknown[]) => makePermission({ tool: 'AskUserQuestion', isQuestion: true, input: { questions: qs } });
    const one = { question: 'Which port?', header: 'Port', multiSelect: false, options: [{ label: '3000', description: '' }, { label: '8080', description: '' }] };
    expect(needsKind(wait({ cause: 'question', requests: [q([one])] }), none)).toBe('question');
    expect(needsKind(wait({ cause: 'question', requests: [q([one, one])] }), none)).toBe('questions');
    expect(needsKind(wait({ cause: 'question', requests: [q([{ ...one, multiSelect: true }])] }), none)).toBe('questions');
    expect(needsKind(wait({ requests: [makePermission({ tool: 'ExitPlanMode', input: { plan: 'x' } })] }), none)).toBe('plan');
    expect(needsKind(wait({ cause: 'error' }), none)).toBe('error');
    const item = makeAttention({ sessionId: 's1' });
    expect(needsKind(wait({ attention: item }), none)).toBe('loading');
    expect(needsKind(wait({ attention: item }), new Set(['s1']))).toBe('terminal');
    expect(needsKind(wait({}), none)).toBe('terminal');
  });
  it('one column at every width (IDX-1183: a 960 px column, Needs you then Working then Done today)', () => {
    expect([1926, 1700, 1664, 1280, 1184, 800].map(columnsFor)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(columnsFor(null)).toBe(1);
  });
  it('Working is the chat status, oldest start first, never a waiting chat, archived or shell', () => {
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', status: 'working', lastActivityAt: NOW - 5 * MIN }),
      b: makeSession({ id: 'b', projectId: 'p1', status: 'working', lastActivityAt: NOW - 20 * MIN }),
      w: makeSession({ id: 'w', projectId: 'p1', status: 'working' }),
      x: makeSession({ id: 'x', projectId: 'p1', status: 'working', archived: true }),
      s: makeSession({ id: 's', projectId: 'p1', status: 'working', kind: 'shell' }),
      i: makeSession({ id: 'i', projectId: 'p1', status: 'idle' }),
    };
    const rows = workingRows({ sessions, projects: P, pendingArchive: {}, waiting: new Set(['w']) });
    expect(rows.map((r) => r.session.id)).toEqual(['b', 'a']);
    const withTurn = workingRows({ sessions: { a: { ...sessions.a, turnStartedAt: NOW - 90_000 } as never, b: sessions.b }, projects: P, pendingArchive: {}, waiting: new Set() });
    expect(withTurn.find((r) => r.session.id === 'a')).toMatchObject({ exact: true, startedAt: NOW - 90_000 });
    expect(withTurn.find((r) => r.session.id === 'b')?.exact).toBe(false);
  });
  it('IDX-1478: a chat whose turn ended while its own agents still run stays in Working, agents listed; ended agents and waiting chats do not', () => {
    const lane = (sessionId: string, pid: number, o: Record<string, unknown> = {}) => ({ sessionId, pid, startedAt: NOW - 40 * MIN + pid, alive: true, kind: 'agent' as const, program: 'claude', name: `Lane ${pid}`, ...o });
    const sessions = {
      lead: makeSession({ id: 'lead', projectId: 'p2', status: 'done' }),
      gone: makeSession({ id: 'gone', projectId: 'p1', status: 'idle' }),
      ask: makeSession({ id: 'ask', projectId: 'p1', status: 'idle' }),
      own: makeSession({ id: 'own', projectId: 'p1', status: 'working', lastActivityAt: NOW - MIN }),
    };
    const agents = { lead: [lane('lead', 2), lane('lead', 1)], gone: [lane('gone', 3, { alive: false, endedAt: NOW - MIN })], ask: [lane('ask', 4)], own: [lane('own', 5)] };
    const rows = workingRows({ sessions, projects: P, pendingArchive: {}, waiting: new Set(['ask']), agents });
    expect(rows.map((r) => r.session.id)).toEqual(['lead', 'own']);
    const lead = rows[0]!;
    expect(lead).toMatchObject({ agentsOnly: true, exact: true, startedAt: NOW - 40 * MIN + 1 });
    expect(lead.agents.map((a) => a.pid)).toEqual([1, 2]);
    expect(rows[1]).toMatchObject({ agentsOnly: false });
    expect(rows[1]!.agents.map((a) => a.pid)).toEqual([5]);
    // Without the scan the old rule holds.
    expect(workingRows({ sessions, projects: P, pendingArchive: {}, waiting: new Set() }).map((r) => r.session.id)).toEqual(['own']);
  });
  it('IDX-1620: a chat the host calls Working (a helper, Worker or job alive in it) is in Working even with an idle turn and no scanned program; a waiting chat still is not', () => {
    const sessions = {
      job: makeSession({ id: 'job', projectId: 'p1', status: 'idle', lastActivityAt: NOW - 3 * MIN }),
      ask: makeSession({ id: 'ask', projectId: 'p1', status: 'idle' }),
      none: makeSession({ id: 'none', projectId: 'p1', status: 'idle' }),
    };
    const rows = workingRows({ sessions, projects: P, pendingArchive: {}, waiting: new Set(['ask']), hostWorking: new Set(['job', 'ask']) });
    expect(rows.map((r) => r.session.id)).toEqual(['job']);
    expect(rows[0]).toMatchObject({ agentsOnly: true, agents: [], exact: false });
    expect(workingRows({ sessions, projects: P, pendingArchive: {}, waiting: new Set(['ask']) })).toEqual([]);
  });
  it('quiet shows after 30 s of silence and not before; unknown is not invented', () => {
    expect(quietMs(undefined, NOW)).toBeNull();
    expect(quietMs(NOW - 10_000, NOW)).toBeNull();
    expect(quietMs(NOW - 31_000, NOW)).toBe(31_000);
  });
  it('Done today: newest first, one row per chat, skips chats that wait or work, unread from the done item', () => {
    const sessions = { d1: makeSession({ id: 'd1' }), d2: makeSession({ id: 'd2' }), d3: makeSession({ id: 'd3' }), gone: makeSession({ id: 'gone', archived: true }) };
    const rows = doneRows([result({ sessionId: 'd1', finishedAt: NOW - 30 * MIN }), result({ sessionId: 'd2', finishedAt: NOW - 5 * MIN }), result({ sessionId: 'd3' }), result({ sessionId: 'gone' }), result({ sessionId: 'd2', finishedAt: NOW - 50 * MIN })],
      { sessions, projects: P, pendingArchive: {}, attention: [makeAttention({ sessionId: 'd1', kind: 'done' })], busy: new Set(['d3']) });
    expect(rows.map((r) => r.session.id)).toEqual(['d2', 'd1']);
    expect(rows.map((r) => r.unread)).toEqual([false, true]);
    const failed = result({ sessionId: 'd1', outcome: 'failed', finishedAt: NOW });
    const queued = makeSession({ id: 'q', status: 'idle' });
    expect(doneRows([failed], { sessions, projects: P, pendingArchive: {}, attention: [], busy: new Set() })).toEqual([]);
    expect(workingRows({ sessions: { q: queued }, projects: P, pendingArchive: {}, waiting: new Set(), queued: new Set(['q']) }).map((r) => r.session.id)).toEqual(['q']);
    expect(doneRows([result({ sessionId: 'q' })], { sessions: { q: queued }, projects: P, pendingArchive: {}, attention: [], busy: new Set(), queued: new Set(['q']) })).toEqual([]);
  });
  it('Done today leaves out a chat an older build put away or parked', () => {
    const sessions = { d1: makeSession({ id: 'd1' }), d2: makeSession({ id: 'd2' }) };
    const rows = doneRows([result({ sessionId: 'd1' }), result({ sessionId: 'd2' })], { sessions, projects: P, pendingArchive: {}, attention: [], busy: new Set(), away: new Set(['d2']) });
    expect(rows.map((r) => r.session.id)).toEqual(['d1']);
  });
  it('the first sentence of a summary; nothing for no summary', () => {
    expect(firstSentence('Renamed the button. Then checked it.')).toBe('Renamed the button.');
    expect(firstSentence('One line without a stop')).toBe('One line without a stop');
    expect(firstSentence('  \n')).toBeNull();
    expect(firstSentence(null)).toBeNull();
  });
  it('startOfLocalDay is local midnight', () => {
    const d = new Date(startOfLocalDay(NOW));
    expect([d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()]).toEqual([0, 0, 0, 0]);
    expect(startOfLocalDay(NOW)).toBeLessThanOrEqual(NOW);
  });
  it('unsaved work lists Quiet or Dormant folders with unsaved work only; tickets group by label and take the loudest state', () => {
    const card = (o: object) => ({ projectId: 'p2', unsaved: true, state: 'dormant', folderMissing: false, lastActivityAt: NOW - 1000 * MIN, ...o }) as never;
    expect(unsavedRows({ cards: { p2: card({}), p1: card({ projectId: 'p1', state: 'active' }) }, projects: P }).map((u) => u.projectId)).toEqual(['p2']);
    const at = (m: number) => ({ lastActivityAt: NOW - m * MIN, createdAt: NOW - (m + 10) * MIN });
    const chats = [makeSession({ id: 'a', ...at(60), labels: { ticket: 'IDX-9' } }), makeSession({ id: 'b', status: 'working', ...at(30), labels: { ticket: 'IDX-9' } }), makeSession({ id: 'c', ...at(10 * 60 * 24 * 90), labels: { ticket: 'IDX-1' } })];
    const t = ticketRows(chats, { waiting: new Set(), attention: [], now: NOW });
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ key: 'IDX-9', state: 'running' });
    expect(ticketRows(chats, { waiting: new Set(['a']), attention: [], now: NOW })[0]?.state).toBe('needs_you');
  });
  it('J and K walk Needs you, To review, Working, then Done', () => {
    expect(walkOrder(['a', 'b'], ['r'], ['c'], ['d'])).toEqual(['n:a', 'n:b', 'd:r', 'w:c', 'd:d']);
  });
});
