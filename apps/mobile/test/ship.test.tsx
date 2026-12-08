import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { ChatResult, PrCheck, PrInfo } from '@idx/protocol/schemas';
import { PrChip, ShipCard } from '../src/chat/ShipCard';
import { ChatV2 } from '../src/screens/ChatV2';
import { ChangesScreen } from '../src/screens/Changes';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';
import { phoneShip } from '@idx/phone-core';

/** IDX-1166 (lane F): the iPhone app's turn-end card is read only, the chip says the state in words, Send failure asks first from the 3rd send. */
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = async (ui: React.ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{ui}</SafeAreaProvider>);
const result = (over: Partial<ChatResult> = {}): ChatResult => ({
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Added the helper.', finishedAt: 1, outcome: 'done',
  files: { count: 3, add: 120, del: 14, list: [{ path: 'src/sort.py', add: 100, del: 10 }, { path: 'src/util/names.py', add: 15, del: 4 }, { path: 'tests/test_sort.py', add: 5, del: 0 }], diff: true },
  workedMs: 1000, steps: 3, ...over,
});
const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894', ...over });
const chk = (name: string, bucket: PrCheck['bucket']): PrCheck => ({ name, workflow: 'CI', state: bucket.toUpperCase(), bucket, link: '', startedAt: null, completedAt: null });
const calls: Array<[string, unknown]> = [];
let sendFailure: (p: { confirmThird?: boolean }) => unknown = () => ({ messageId: 'm' });
const conn = {
  call: jest.fn(async (method: string, params: unknown) => {
    calls.push([method, params]);
    if (method === 'session.result') return result();
    if (method === 'pr.failureReport') return { text: 'The pull request checks failed.', failing: 1 };
    if (method === 'pr.sendFailure') return sendFailure(params as { confirmThird?: boolean });
    if (method === 'pr.checks') return null;
    if (method === 'pr.status') return null;
    if (method === 'session.diff') return [{ path: 'src/sort.py', patch: '@@ -1,2 +1,3 @@\n keep\n-old\n+new\n+newer\n', add: 2, del: 1 }];
    return {};
  }),
} as unknown as Connection;

afterEach(() => { cleanup(); calls.length = 0; sendFailure = () => ({ messageId: 'm' }); usePrs.setState({ byChat: {}, fixSentAt: {} }); useApp.setState({ conn: 'online', route: { name: 'inbox' }, history: [] }); });
jest.setTimeout(30_000);

describe('the turn-end card (iPhone app)', () => {
  it('shows head counts, files and Review, and no Commit, Undo, Revert or Push button', async () => {
    useApp.setState({ conn: 'online' });
    await wrap(<ShipCard id="s" conn={conn} working={false} />);
    const card = await screen.findByTestId('turn-end-card');
    expect(within(card).getByTestId('ship-head').props.children).toBe('3 files changed');
    expect(within(card).getByText('sort.py')).toBeTruthy();
    expect(within(card).getByTestId('see-changes')).toBeTruthy();
    expect(within(card).getByTestId('from-the-mac')).toBeTruthy();
    const buttons = within(card).queryAllByRole('button').map((b) => JSON.stringify(b.props.accessibilityLabel ?? ''));
    expect(buttons.length).toBeGreaterThan(0);
    for (const word of ['Commit', 'Undo', 'Revert', 'Push', 'Accept']) expect(buttons.join('|')).not.toContain(word);
  });
  it('is hidden while the chat works', async () => {
    useApp.setState({ conn: 'online' });
    await wrap(<ShipCard id="s" conn={conn} working />);
    expect(screen.queryByTestId('turn-end-card')).toBeNull();
  });
  it.each([
    ['running', pr({ checks: 'pending' }), [chk('a', 'pass'), chk('b', 'pending')], 'PR #894 · Checks running 1 of 2', '◌'],
    ['passed', pr({ checks: 'passing' }), [chk('a', 'pass')], 'PR #894 · Checks passed', '✓'],
    ['failing', pr(), [chk('build', 'fail'), chk('lint', 'fail')], 'PR #894 · 2 checks failing: build, lint', '✕'],
  ])('PR %s: the row says it in words beside a shape', async (_n, p, checks, text, glyph) => {
    useApp.setState({ conn: 'online' });
    putPr('s', { pr: p as PrInfo, checks: checks as PrCheck[], loaded: true });
    await wrap(<ShipCard id="s" conn={conn} working={false} />);
    const row = await screen.findByTestId('ship-row');
    expect(within(row).getByText(text as string)).toBeTruthy();
    expect(within(row).getByTestId('ship-glyph', { includeHiddenElements: true }).props.children).toBe(glyph);
  });
  it('the chip names number, shape and word; its accessible name has the long word', async () => {
    await wrap(<PrChip ship={phoneShip(pr(), [chk('build', 'fail'), chk('lint', 'fail')])} />);
    const chip = screen.getByTestId('pr-chip');
    expect(chip.props.accessibilityLabel).toBe('PR #894: 2 checks failing');
    expect(screen.getByText('Checks failing')).toBeTruthy();
  });
});

describe('Send failure to agent (iPhone app)', () => {
  // IDX-1354: as on the Mac, the first and second send are one press; the Mac's loop guard (third send) opens the sheet to ask.
  const mount = async () => {
    useApp.setState({ conn: 'online' });
    putPr('s', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    await wrap(<ShipCard id="s" conn={conn} working={false} />);
  };
  it('one press sends one message and says the fix was sent; no sheet', async () => {
    await mount();
    await act(async () => { fireEvent.press(await screen.findByTestId('send-failure')); });
    await waitFor(() => expect(screen.getByTestId('fix-sent')).toBeTruthy());
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toEqual([['pr.sendFailure', { sessionId: 's' }]]);
    expect(screen.queryByTestId('send-failure-sheet')).toBeNull();
  });
  it('from the 3rd send the sheet asks "Send again?" at Medium risk; Not now sends nothing more; Send sends with confirmThird', async () => {
    sendFailure = (p) => { if (p.confirmThird !== true) throw new Error('The agent has tried 3 times on this PR. Send again?'); return { messageId: 'm' }; };
    await mount();
    await act(async () => { fireEvent.press(await screen.findByTestId('send-failure')); });
    await screen.findByText('The agent has already tried 3 times on this PR. This would be try 4. Send again?');
    expect(screen.getByTestId('risk-word').props.children).toBe('Medium risk');
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId('send-failure-go').props.accessibilityState.disabled).toBe(false));
    await act(async () => { fireEvent.press(screen.getByTestId('send-failure-go')); });
    await waitFor(() => expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toHaveLength(2));
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')[1]![1]).toEqual({ sessionId: 's', confirmThird: true });
  });
  it('a send that fails for another reason opens the sheet with the reason and Send again', async () => {
    sendFailure = () => { throw new Error('The pull request is closed.'); };
    await mount();
    await act(async () => { fireEvent.press(await screen.findByTestId('send-failure')); });
    expect(await screen.findByText('The pull request is closed.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('send-failure-cancel'));
    expect(calls.filter((c) => c[0] === 'pr.sendFailure')).toHaveLength(1);
  });
});

describe('the Changes screen and the chat (iPhone app)', () => {
  it('Review opens the turn\'s changes, read only: numbered lines, no revert or accept', async () => {
    useApp.setState({ conn: 'online', sessions: {}, projects: [] });
    await wrap(<ChangesScreen conn={conn} id="s" summaryId="sum" />);
    expect(await screen.findByTestId('diff-file')).toBeTruthy();
    expect(screen.getByTestId('changes-total').props.children.join('')).toContain('1 file');
    expect(screen.queryByText(/Revert|Accept|Undo$/)).toBeNull();
    expect(calls.find((c) => c[0] === 'session.diff')![1]).toEqual({ sessionId: 's', messageId: 'sum' });
  });
  it('the chat details carry the pull request row once the Mac has said there is a pull request', async () => {
    useApp.setState({ conn: 'online', hosts: [], sessions: { s: { id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1, model: 'opus', permissionMode: 'ask' } as never }, projects: [], attention: [], labs: null,
      chats: { s: { messages: [], pending: [], streaming: {}, loaded: true } } });
    putPr('s', { pr: pr(), checks: [chk('build', 'fail')], loaded: true });
    await wrap(<ChatV2 id="s" conn={conn} />);
    await fireEvent.press(await screen.findByTestId('chat-menu-open')); await fireEvent.press(await screen.findByTestId('chat-menu-settings'));
    expect(within(await screen.findByTestId('sheet-pr')).getByText(/#894/)).toBeTruthy();
  });
});
