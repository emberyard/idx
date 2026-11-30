import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatResult, Message, PrCheck, PrInfo, Project, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { MessageView } from './parts/Message';
import { TurnEndCard } from './parts/TurnEndCard';
import { PrChip } from './parts/PrChip';
import { CommandWell } from './parts/Approve';
import { ChatScreen } from './screens/Chat';
import { Home } from './screens/Home';
import { putPr, usePrs } from './ship';
import { setHome, usePhone, NO_SAFETY } from './store';
import { phoneShip } from '@idx/phone-core';

/** IDX-1166 (lane F): the phone web turn-end card is read only; the PR chip; Send failure to agent with the 3rd-send confirm. */
const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = (over: Partial<Session> = {}): Session => ({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Sort helper', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false, ...over } as Session);
const result = (over: Partial<ChatResult> = {}): ChatResult => ({
  sessionId: 's1', projectId: 'p1', replyId: 'r', summaryId: 'sum', spokenSummary: 'Added the helper.', finishedAt: now, outcome: 'done',
  files: { count: 3, add: 120, del: 14, list: [{ path: 'src/sort.py', add: 100, del: 10 }, { path: 'src/util/names.py', add: 15, del: 4 }, { path: 'tests/test_sort.py', add: 5, del: 0 }], diff: true },
  workedMs: 12_000, steps: 4, ...over,
});
const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894', ...over });
const chk = (name: string, bucket: PrCheck['bucket']): PrCheck => ({ name, workflow: 'CI', state: bucket.toUpperCase(), bucket, link: '', startedAt: null, completedAt: null });
const calls: Array<[string, unknown]> = [];
const call = vi.fn(async (method: string, params: unknown) => {
  calls.push([method, params]);
  if (method === 'pr.failureReport') return { text: 'The pull request checks failed. PR #894 "Sort helper".', failing: 2 };
  return {};
});
const conn = { call, retryNow: vi.fn() } as unknown as Connection;
const withConn = (ui: React.ReactElement) => render(<ConnContext.Provider value={conn}>{ui}</ConnContext.Provider>);

afterEach(() => { cleanup(); calls.length = 0; call.mockClear(); usePrs.setState({ byChat: {}, fixSentAt: {} }); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {}, results: {} }); window.location.hash = ''; });

describe('the turn-end card on the phone', () => {
  it('shows head counts, file rows and Review, and no Commit, Undo, Revert or Push button', () => {
    usePhone.setState({ conn: 'online' });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    const card = screen.getByTestId('turn-end-card');
    expect(within(card).getByRole('heading', { name: '3 files changed' })).toBeInTheDocument();
    expect(within(card).getByTestId('ship-counts')).toHaveTextContent('+120 −14');
    expect(within(card).getAllByRole('listitem')).toHaveLength(3);
    expect(within(card).getByTestId('see-changes')).toHaveTextContent('See changes');
    expect(within(card).getByTestId('see-changes').getAttribute('href')).toContain('changes');
    const buttons = [...card.querySelectorAll('button, a.btn')].map((b) => b.textContent ?? '');
    for (const word of ['Commit', 'Undo', 'Revert', 'Push', 'Accept', 'Open pull request']) expect(buttons.join('|')).not.toContain(word);
    const mac = within(card).getByTestId('from-the-mac');
    expect(mac).toHaveTextContent('Commit and push from the Mac');
    expect(mac.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('info');
  });
  it('a turn that changed nothing has no card; a merged PR drops the "from the Mac" line', () => {
    usePhone.setState({ conn: 'online' });
    const none = result({ files: { count: 0, add: 0, del: 0, list: [], diff: false } });
    const { container, rerender } = withConn(<TurnEndCard result={none} sessionId="s1" working={false} />);
    expect(container.querySelector('[data-testid="turn-end-card"]')).toBeNull();
    putPr('s1', { pr: pr({ state: 'MERGED' }), checks: [], loaded: true });
    rerender(<ConnContext.Provider value={conn}><TurnEndCard result={result()} sessionId="s1" working={false} /></ConnContext.Provider>);
    expect(screen.getByTestId('ship-row')).toHaveTextContent('PR #894 merged');
    expect(screen.getByTestId('ship-row').querySelector('[data-glyph="merged"] circle')).toBeTruthy();
    expect(screen.getByTestId('open-pr')).toHaveTextContent('Open PR');
    expect(screen.queryByTestId('from-the-mac')).toBeNull();
  });
  it.each([
    ['pending', pr({ checks: 'pending' }), [chk('a', 'pass'), chk('b', 'pending')], 'PR #894 · Checks running 1 of 2', 'pending'],
    ['passing', pr({ checks: 'passing' }), [chk('a', 'pass')], 'PR #894 · Checks passed', 'pass'],
    ['failing', pr(), [chk('build', 'fail'), chk('lint', 'fail')], 'PR #894 · 2 checks failing: build, lint', 'fail'],
  ])('PR %s: the ship row says it in words with a %s shape', (_n, p, checks, text, glyph) => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: p as PrInfo, checks: checks as PrCheck[], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    expect(screen.getByTestId('ship-row')).toHaveTextContent(text as string);
    expect(screen.getByTestId('ship-row').querySelector('[data-testid="check-glyph"]')?.getAttribute('data-glyph')).toBe(glyph);
  });
  it('a failing row paints only the failing count red; the number and check names stay muted', () => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: pr(), checks: [chk('build', 'fail'), chk('lint', 'fail')], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    const row = screen.getByTestId('ship-row');
    const red = row.querySelectorAll('.word-danger');
    expect(red).toHaveLength(1);
    expect(red[0]).toHaveTextContent(/^2 checks failing$/);
    expect(row.querySelector('.ship-muted')).toHaveTextContent('PR #894');
  });
  it('only a failing PR offers Send failure; passing and running offer Open PR', () => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: pr({ checks: 'passing' }), checks: [chk('a', 'pass')], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    expect(screen.queryByTestId('send-failure')).toBeNull();
    expect(screen.getByTestId('open-pr')).toHaveTextContent('Open PR');
  });
  it('a failing card shows send (no re-run: the Mac refuses pr.rerunFailed from a phone), and See changes as a link', () => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    const card = screen.getByTestId('turn-end-card');
    expect(within(card).getByTestId('send-failure')).toHaveTextContent('Send failure to agent');
    expect(within(card).queryByTestId('rerun-checks')).toBeNull();
    const see = within(card).getByTestId('see-changes');
    expect(see.tagName).toBe('A');
    expect(see.className).not.toContain('btn');
    expect(card.querySelector('details')).toBeNull();
  });
});

describe('the PR chip', () => {
  it('names the number, a glyph and the short word, and its accessible name has the long word', () => {
    render(<PrChip ship={phoneShip(pr(), [chk('build', 'fail'), chk('lint', 'fail')])} />);
    const chip = screen.getByTestId('pr-chip');
    expect(chip).toHaveTextContent('#894');
    expect(chip).toHaveTextContent('Checks failing');
    expect(chip.getAttribute('aria-label')).toBe('PR #894: 2 checks failing');
    expect(chip.getAttribute('data-glyph')).toBe('fail');
  });
  it('shows in the chat header and in an Inbox Done row, from the Mac\'s pr state only', () => {
    setHome({ projects: [project], sessions: [session()], attention: [{ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 1000 } as never], profiles: [] }, now);
    usePhone.setState({ conn: 'online', loadedAt: now, fromCache: false, results: { s1: result() } });
    putPr('s1', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    withConn(<Home />);
    // The card's headline already says "Checks failing"; its chip is the number and the cross, so the words are on screen once.
    const card = screen.getByTestId('needs-card');
    expect(within(card).getByTestId('pr-chip')).toHaveTextContent('#894');
    expect(within(card).getByTestId('pr-chip')).not.toHaveTextContent('Checks failing');
    expect(within(card).getAllByText('Checks failing')).toHaveLength(1);
    expect(screen.queryByTestId('nothing-needs-you')).toBeNull();
    cleanup();
    usePhone.setState({ conn: 'online', projects: [project], sessions: { s1: session() }, chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } }, loadedAt: now });
    withConn(<ChatScreen id="s1" />);
    expect(screen.getAllByTestId('pr-chip').length).toBeGreaterThan(0);
  });
});

describe('Send failure to agent', () => {
  const open = async () => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working={false} />);
    fireEvent.click(screen.getByTestId('send-failure'));
    await screen.findByTestId('failure-report');
  };
  it('opens a sheet with Not now on the left of the send, and the text the agent gets behind a fold', async () => {
    await open();
    const sheet = screen.getByTestId('send-failure-sheet');
    const [left, right] = [...sheet.querySelectorAll('.sheet-actions button')];
    expect(left).toHaveTextContent('Not now');
    expect(right).toHaveTextContent('Send failure to agent');
    expect(sheet).toHaveTextContent('What the agent gets');
    expect(calls.map((c) => c[0])).not.toContain('pr.sendFailure');
  });
  it('Not now sends nothing', async () => {
    await open();
    fireEvent.click(screen.getByTestId('send-failure-cancel'));
    expect(screen.queryByTestId('send-failure-sheet')).toBeNull();
    expect(calls.map((c) => c[0])).not.toContain('pr.sendFailure');
  });
  it('sends one message (no confirmThird) and says the fix was sent', async () => {
    await open();
    fireEvent.click(screen.getByTestId('send-failure-go'));
    await waitFor(() => expect(screen.getByTestId('fix-sent')).toHaveTextContent('Fix sent just now · waiting for the agent'));
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toEqual([['pr.sendFailure', { sessionId: 's1' }]]);
  });
  it('from the 3rd send the Mac refuses until asked, and the sheet asks "Send again?" at Medium risk before it sends with confirmThird', async () => {
    call.mockImplementation(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'pr.failureReport') return { text: 'report', failing: 1 };
      if (method === 'pr.sendFailure' && (params as { confirmThird?: boolean }).confirmThird !== true) throw new Error('The agent has tried 3 times on this PR. Send again?');
      return {};
    });
    await open();
    fireEvent.click(screen.getByTestId('send-failure-go'));
    await screen.findByText('The agent has already tried 3 times on this PR. This would be try 4. Send again?');
    expect(screen.getByTestId('risk-word')).toHaveTextContent('Medium risk');
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toHaveLength(1);
    const [left, right] = [...screen.getByTestId('send-failure-sheet').querySelectorAll('.sheet-actions button')];
    expect(left).toHaveTextContent('Not now');
    fireEvent.click(right!);
    await waitFor(() => expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toHaveLength(2));
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')[1]![1]).toEqual({ sessionId: 's1', confirmThird: true });
    call.mockImplementation(async (method: string, params: unknown) => { calls.push([method, params]); return method === 'pr.failureReport' ? { text: 'report', failing: 1 } : {}; });
  });
  it('is disabled while the chat works', () => {
    usePhone.setState({ conn: 'online' });
    putPr('s1', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    withConn(<TurnEndCard result={result()} sessionId="s1" working />);
    expect(screen.getByTestId('send-failure')).toBeDisabled();
  });
});

describe('review comments and notes in the transcript', () => {
  const user = (parts: Message['parts']): Message => ({ id: 'u', sessionId: 's1', role: 'user', ts: 1, parts } as Message);
  it('a message with line comments is a "Review comments (2)" bubble, the full text one fold away', () => {
    render(<MessageView results={new Map()} m={user([{ type: 'text', text: 'Review comments on your changes (2). Address each one.' }, { type: 'review_comments', items: [{ id: 'a', path: 'src/sort.py', line: 12, endLine: 12, text: 'Why a loop?' }, { id: 'b', path: 'src/x.py', line: 3, endLine: 5, text: 'Rename' }] }])} />);
    const b = screen.getByTestId('review-comments-bubble');
    expect(b).toHaveTextContent('Review comments (2)');
    expect(b).toHaveTextContent('sort.py:12');
    expect(b).toHaveTextContent('Why a loop?');
    expect(b).toHaveTextContent('Show the full message');
  });
  it('a note after a revert is the muted "Told the agent" line above the message', () => {
    render(<MessageView results={new Map()} m={user([{ type: 'agent_note', text: 'Note from IDX: src/a.ts: whole file put back to before turn 2. Re-read.' }, { type: 'text', text: 'Carry on' }])} />);
    const note = screen.getByTestId('agent-note');
    expect(note).toHaveTextContent('Told the agent: 1 file reverted');
    expect(screen.queryByTestId('agent-note-detail')).toBeNull();
    fireEvent.click(note);
    expect(screen.getByTestId('agent-note-detail')).toHaveTextContent('whole file put back');
    expect(screen.getByTestId('msg-user')).toHaveTextContent('Carry on');
  });
});

describe('Copy command', () => {
  it('swaps the copy icon for a check mark after a copy, then back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<CommandWell text="ls" />);
    const btn = () => screen.getByRole('button', { name: /^Cop/ });
    expect(btn().querySelector('path')?.getAttribute('d')).not.toBe('M20 6 9 17 4 12');
    fireEvent.click(btn());
    await waitFor(() => expect(btn().querySelector('path')?.getAttribute('d')).toBe('M20 6 9 17 4 12'));
    vi.advanceTimersByTime(1600);
    await waitFor(() => expect(btn().querySelector('path')?.getAttribute('d')).not.toBe('M20 6 9 17 4 12'));
    vi.useRealTimers();
  });
});
