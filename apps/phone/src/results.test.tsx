import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Attention, ChatResult, FileDiff, Project, Session } from '@idx/protocol/schemas';
import { ConnContext, hrefOf, loadHome, parseRoute } from './app';
import type { Connection } from './connection';
import { ResultCard, filesLine, resultRepeats } from './parts/ResultCard';
import { ChangesScreen, phoneLines } from './screens/Changes';
import { ChatScreen } from './screens/Chat';
import { Home } from './screens/Home';
import { CATCH_UP_KEY, NO_SAFETY, catchUpRows, usePhone } from './store';

/** IDX-674 P0: the result card, the read-only changes view and the catch-up list. */
const A = PHONE_REMOTE.app;
const session = (id: string, over: Partial<Session> = {}): Session => ({
  id, projectId: 'p1', profileId: 'personal', kind: 'claude', title: `Chat ${id}`, status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over,
} as Session);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder' } as unknown as Project;
const result = (sessionId: string, over: Partial<ChatResult> = {}): ChatResult => ({
  sessionId, projectId: 'p1', replyId: 'r', summaryId: 'sum', spokenSummary: 'Fixed the login bug. Added a test.', finishedAt: Date.now() - 60_000, outcome: 'done',
  files: { count: 2, add: 25, del: 2, list: [{ path: 'a.ts', add: 5, del: 2 }, { path: 'b.ts', add: 20, del: 0 }], diff: true }, workedMs: 42_000, steps: 3, ...over,
});
const att = (sessionId: string, kind: Attention['kind']): Attention => ({ sessionId, projectId: 'p1', kind, since: 1 });
const seed = (over: Partial<ReturnType<typeof usePhone.getState>> = {}) => usePhone.setState({
  conn: 'online', projects: [project], sessions: { a: session('a'), b: session('b') }, attention: [], snoozes: [], chats: {}, safety: NO_SAFETY, profiles: [], results: {}, catchUp: [], ...over,
});
const withConn = (call: (m: string, p: unknown) => unknown, node: React.ReactNode) => render(<ConnContext.Provider value={{ call: vi.fn(async (m: string, p: unknown) => call(m, p)) } as unknown as Connection}>{node}</ConnContext.Provider>);

afterEach(() => { cleanup(); window.location.hash = ''; try { window.localStorage.clear(); } catch { /* none */ } });

describe('result card', () => {
  it('shows the spoken summary, files and time, and opens the changes', () => {
    render(<ResultCard result={result('a')} />);
    expect(screen.getByTestId('result-summary').textContent).toBe('Fixed the login bug. Added a test.');
    expect(screen.getByText(/2 files · \+25 −2/)).toBeTruthy();
    expect(screen.getByTestId('see-changes').getAttribute('href')).toBe(hrefOf({ name: 'changes', id: 'a', summaryId: 'sum' }));
    expect(parseRoute(hrefOf({ name: 'changes', id: 'a b', summaryId: 'sum/1' }))).toEqual({ name: 'changes', id: 'a b', summaryId: 'sum/1' });
  });

  it('says so when there was no written answer, and offers no changes it cannot show', () => {
    render(<ResultCard result={result('a', { spokenSummary: null, files: { count: 0, add: 0, del: 0, list: [], diff: false } })} />);
    expect(screen.getByTestId('result-summary').textContent).toBe(A.noSummary);
    expect(screen.queryByTestId('see-changes')).toBeNull();
    expect(filesLine(result('a', { files: { count: 0, add: 0, del: 0, list: [], diff: false } }))).toBeNull();
  });

  it('drops the card when it only repeats the reply, and drops the sentence when the card still has files', () => {
    const same = 'permission allow';
    expect(resultRepeats(same, same)).toBe(true);
    expect(resultRepeats(same, `${same}.`)).toBe(true);
    expect(resultRepeats(same, 'other')).toBe(false);
    const bare = result('a', { spokenSummary: same, files: { count: 0, add: 0, del: 0, list: [], diff: false }, workedMs: null, steps: null });
    const { rerender } = render(<ResultCard result={bare} repeats />);
    expect(screen.queryByTestId('result-card')).toBeNull();
    rerender(<ResultCard result={result('a', { spokenSummary: same })} repeats />);
    expect(screen.getByTestId('result-card')).toBeTruthy();
    expect(screen.queryByTestId('result-summary')).toBeNull();
    expect(screen.getByTestId('see-changes')).toBeTruthy();
  });

  it('the chat loads its result when a turn is over, and hides it while working', async () => {
    seed({ chats: { a: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const calls: string[] = [];
    withConn((m) => { calls.push(m); return m === 'session.result' ? result('a') : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}; }, <ChatScreen id="a" />);
    await screen.findByTestId('turn-end-card');
    expect(calls).toContain('session.result');
    act(() => { usePhone.setState((s) => ({ sessions: { ...s.sessions, a: session('a', { status: 'working' }) } })); });
    expect(screen.queryByTestId('turn-end-card')).toBeNull();
  });
});

describe('changes view (read only)', () => {
  it('cuts a long patch for the phone and says how much is on the Mac', () => {
    const patch = ['diff --git a/x b/x', 'index 1..2', '--- a/x', '+++ b/x', '@@ -1,3 +1,3 @@', ...Array.from({ length: 300 }, (_, i) => `+line ${i}`)].join('\n');
    const { lines, more } = phoneLines(patch);
    expect(lines[0]).toBe('@@ -1,3 +1,3 @@');
    expect(lines).toHaveLength(PHONE_REMOTE.results.diffLinesMax);
    expect(more).toBe(301 - PHONE_REMOTE.results.diffLinesMax);
  });

  it('lists each file with its lines, binary files in words; nothing can be reverted', async () => {
    seed();
    const diffs: FileDiff[] = [{ path: 'a.ts', patch: '@@ -1 +1 @@\n-old\n+new\n', add: 1, del: 1 }, { path: 'logo.png', patch: '', kind: 'binary', add: 0, del: 0 }];
    let asked: unknown = null;
    withConn((m, p) => { if (m === 'session.diff') { asked = p; return diffs; } return {}; }, <ChangesScreen id="a" summaryId="sum" />);
    const files = await screen.findAllByTestId('diff-file');
    expect(asked).toEqual({ sessionId: 'a', messageId: 'sum' });
    expect(files).toHaveLength(2);
    expect(within(files[0]!).getByTestId('diff-lines').textContent).toContain('+new');
    expect(within(files[1]!).getByText(A.binaryFile)).toBeTruthy();
    // IDX-922: a binary file says so on its row instead of "+0 −0".
    expect(files[1]!.querySelector('[data-fold-summary]')!.textContent).not.toContain('+0');
    expect(screen.getByText(A.changesReadOnly)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /revert|undo/i })).toBeNull();
  });

  it('an answer whose changes are gone says so', async () => {
    seed();
    withConn((m) => { if (m === 'session.diff') throw new Error('not found'); return {}; }, <ChangesScreen id="a" summaryId="gone" />);
    expect((await screen.findByTestId('changes-gone')).textContent).toBe(A.changesUnavailable);
  });
});

describe('catch-up list', () => {
  it('shows what finished while you were away, never a chat that needs you or works again', () => {
    const rows = catchUpRows({ catchUp: [result('a'), result('b'), result('c')], attention: [att('b', 'permission')], sessions: { a: session('a'), b: session('b'), c: session('c', { status: 'working' }) }, projects: [project] });
    expect(rows.map((r) => r.result.sessionId)).toEqual(['a']);
  });

  it('Home reads it since the last Clear, and a finished chat in Done today says its answer\'s first sentence and files', async () => {
    window.localStorage.setItem(CATCH_UP_KEY, '1234');
    const calls: Array<[string, unknown]> = [];
    const conn = { call: vi.fn(async (m: string, p: unknown) => {
      calls.push([m, p]);
      if (m === 'project.list') return [project];
      if (m === 'session.list') return [session('a', { lastEventAt: Date.now() - 60_000 }), session('b')];
      if (m === 'session.results') return [result('a')];
      if (m === 'attention.list' || m === 'profile.list' || m === 'snooze.list') return [];
      return {};
    }) } as unknown as Connection;
    seed();
    await loadHome(conn);
    expect(calls.find(([m]) => m === 'session.results')?.[1]).toEqual({ since: 1234 });
    render(<ConnContext.Provider value={conn}><Home /></ConnContext.Provider>);
    const row = (await screen.findAllByTestId('done-row')).find((r) => r.getAttribute('href') === hrefOf({ name: 'chat', id: 'a' }))!;
    expect(row.textContent).toContain('Fixed the login bug. Added a test.');
    expect(row.textContent).toContain('2 files · +25 −2');
  });

  it('an older Mac without results shows no catch-up list', async () => {
    seed();
    const conn = { call: vi.fn(async (m: string) => { if (m === 'session.results') throw new Error('Method not found'); if (m.endsWith('.list')) return []; return {}; }) } as unknown as Connection;
    await loadHome(conn);
    expect(usePhone.getState().catchUp).toEqual([]);
  });
});
