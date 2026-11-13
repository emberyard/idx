import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Linking } from 'react-native';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { INTERRUPT, PHONE_CHAT_LAB_ID, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Message, Session } from '@idx/protocol/schemas';
import type { ToolCardData } from '@idx/phone-core';

jest.mock('expo-file-system', () => {
  class File {
    constructor(_dir: unknown, _name: string) { /* thread tests do not write the outbox file */ }
    get exists(): boolean { return false; }
    async write(): Promise<void> { /* unused */ }
    async text(): Promise<string> { return ''; }
    delete(): void { /* unused */ }
  }
  return { File, Paths: { cache: {} } };
});

import { RpcNote } from '../src/chat/RpcNote';
import { ToolCard } from '../src/chat/ToolCard';
import { Prose } from '../src/screens/ChatParts';
import { ChatScreen } from '../src/screens/Chat';
import { workingLine } from '../src/screens/ChatV2';
import { ResultsScreen } from '../src/screens/Results';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (node: ReactElement) => render(<SafeAreaProvider initialMetrics={frame}>{node}</SafeAreaProvider>);
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 10, ...over } as Session);
const msg = (id: string, role: Message['role'], parts: Message['parts']): Message => ({ id, sessionId: 's', role, parts, ts: 1 } as Message);

function card(over: Partial<ToolCardData>): ToolCardData {
  return { id: 'b', name: 'Bash', input: { command: 'pnpm test' }, state: 'done', output: '', diff: null, ...over };
}

describe('message blocks', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

  it('opens a failed step on its error line and keeps a running step closed until it is tapped', async () => {
    const writeText = jest.fn(async (_text?: string) => undefined);
    (globalThis as { navigator?: { clipboard?: { writeText: (s: string) => Promise<void> } } }).navigator = { clipboard: { writeText } };
    await wrap(<ToolCard card={card({ state: 'failed', output: 'all good\nerror: boom' })} />);
    expect(screen.getByTestId('output-error')).toHaveTextContent('error: boom');
    expect(screen.getByTestId('output-line')).toHaveTextContent('all good');
    await fireEvent.press(screen.getByTestId('output-copy'));
    expect(writeText).toHaveBeenCalledWith('all good\nerror: boom');
    await cleanup();
    await wrap(<ToolCard card={card({ id: 'run', state: 'running', output: '' })} />);
    expect(screen.queryByTestId('output-copy')).toBeNull();
    await fireEvent.press(screen.getByTestId('tool-run'));
    expect(screen.getByTestId('tool-output')).toHaveTextContent(new RegExp(PHONE_CHAT_V2.copy.running));
    expect(screen.queryByTestId('output-copy')).toBeNull();
  });

  it('folds a diff past the line cap and still marks added, removed, and context lines', async () => {
    const lines = [
      { kind: 'ctx' as const, text: 'kept' },
      { kind: 'del' as const, text: 'old' },
      ...Array.from({ length: PHONE_CHAT_V2.diffMaxLines }, (_, i) => ({ kind: 'add' as const, text: `n${i}` })),
    ];
    await wrap(<ToolCard card={card({ id: 'e', name: 'Edit', state: 'done', diff: { file: 'a.ts', added: PHONE_CHAT_V2.diffMaxLines, removed: 1, lines } })} />);
    await fireEvent.press(screen.getByTestId('tool-e'));
    expect(screen.getAllByTestId('diff-add')).toHaveLength(PHONE_CHAT_V2.diffMaxLines - 2);
    expect(screen.getByTestId('diff-del')).toBeTruthy();
    expect(screen.getByTestId('diff-ctx')).toBeTruthy();
    expect(screen.getByTestId('diff-more')).toHaveTextContent(PHONE_CHAT_V2.copy.showMore(2));
    await fireEvent.press(screen.getByTestId('diff-more'));
    expect(screen.getAllByTestId('diff-add')).toHaveLength(PHONE_CHAT_V2.diffMaxLines);
  });

  it('renders a heading, a quote, a task list, and a link the phone can open', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await wrap(<Prose text={'# Title\n\n> quoted line\n\n- [x] did it\n- [ ] not yet\n\nSee [docs](https://example.com/a) and **bold** and *slant* and `code`.'} />);
    expect(screen.getByText('Title')).toBeTruthy();
    expect(screen.queryByText('# Title')).toBeNull();
    expect(screen.getByText('quoted line')).toBeTruthy();
    expect(screen.getByText('did it')).toBeTruthy();
    expect(screen.getByText('not yet')).toBeTruthy();
    expect(screen.getByText('bold')).toBeTruthy();
    expect(screen.getByText('slant')).toBeTruthy();
    expect(screen.getByText('code')).toBeTruthy();
    await fireEvent.press(screen.getByText('docs'));
    expect(open).toHaveBeenCalledWith('https://example.com/a');
  });

  it('maps a timeout and an unknown failure, and keeps the raw text behind Details', async () => {
    await wrap(<RpcNote raw="timed out waiting" />);
    expect(screen.getByText('The Mac took too long to answer. Try again.')).toBeTruthy();
    expect(screen.queryByText('timed out waiting')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-error-details'));
    expect(screen.getByTestId('chat-error-raw')).toHaveTextContent('timed out waiting');
    await cleanup();
    await wrap(<RpcNote raw="nope" />);
    expect(screen.getByText(PHONE_CHAT_V2.copy.errorGeneric)).toBeTruthy();
  });

  it('shows a picture note, folded done steps, a stopped line, review comments, and an agent note', async () => {
    const messages = [
      msg('u1', 'user', [{ type: 'image', path: '/vault/shot.png' } as Message['parts'][number]]),
      msg('u2', 'user', [
        { type: 'text', text: 'Please look' },
        { type: 'review_comments', items: [{ id: 'c1', path: 'src/a.ts', line: 4, endLine: 4, text: 'rename this' }] },
      ] as Message['parts']),
      msg('u3', 'user', [
        { type: 'text', text: 'ok' },
        { type: 'agent_note', text: 'src/a.ts: whole file put back' },
      ] as Message['parts']),
      msg('a1', 'assistant', [
        { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'a.ts' } },
        { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: 'b.ts' } },
        { type: 'notice', kind: 'stopped', title: 'Stopped', tone: 'muted' },
      ] as Message['parts']),
      msg('t1', 'tool', [
        { type: 'tool_result', id: 'r1', output: 'a', isError: false },
        { type: 'tool_result', id: 'r2', output: 'b', isError: false },
      ] as Message['parts']),
    ];
    useApp.setState({
      conn: 'online', hosts: [], sessions: { s: session('s') }, projects: [], attention: [],
      labs: [{ id: PHONE_CHAT_LAB_ID, state: 'on', projects: [] }] as never,
      chats: { s: { messages, pending: [], streaming: {}, loaded: true } },
      safety: { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null },
    });
    const conn = {
      call: jest.fn(async (method: string) => {
        if (method === 'session.messages') return { messages, pendingPermissions: [] };
        if (method === 'safety.get') return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
        return null;
      }),
    } as unknown as Connection;
    await wrap(<ChatScreen id="s" conn={conn} />);
    expect(screen.getByText(PHONE_NATIVE.chat.pictureOnMac('shot.png'))).toBeTruthy();
    expect(screen.getByTestId('tool-fold')).toBeTruthy();
    expect(screen.queryByTestId('tool-r1')).toBeNull();
    expect(screen.getByText(`Stopped · ${INTERRUPT.copy.stoppedDetail}`)).toBeTruthy();
    expect(screen.getByTestId('review-comments-bubble')).toBeTruthy();
    expect(screen.queryByText('Please look')).toBeNull();
    await fireEvent.press(screen.getByTestId('review-full-toggle'));
    expect(screen.getByText('Please look')).toBeTruthy();
    expect(screen.queryByText('src/a.ts: whole file put back')).toBeNull();
    await fireEvent.press(screen.getByTestId('agent-note-toggle'));
    expect(screen.getByText('src/a.ts: whole file put back')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('tool-fold-toggle'));
    expect(screen.getByTestId('tool-r1')).toBeTruthy();
  });

  it('omits an age for a future or sub-second turn, and a running step wins over a later finished one', () => {
    const now = 1_700_000_000_000;
    const user = (ts: number) => [{ role: 'user', ts }];
    expect(workingLine(user(now + 5_000), [], now)).toBe(PHONE_REMOTE.app.working);
    expect(workingLine(user(now), [], now)).toBe(PHONE_REMOTE.app.working);
    expect(workingLine(user(now - 59_000), [], now)).toBe(`${PHONE_REMOTE.app.working} · 59s`);
    expect(workingLine(user(now - 10 * 60_000), [], now)).toBe(`${PHONE_REMOTE.app.working} · 10m`);
    expect(workingLine(user(now - 61 * 60_000), [], now)).toBe(`${PHONE_REMOTE.app.working} · 1h 01m`);
    expect(workingLine(user(now - 25 * 60 * 60_000), [], now)).toBe(`${PHONE_REMOTE.app.working} · 1d 1h`);
    const running = card({ id: 'run', state: 'running', name: 'Bash', input: { command: 'pnpm test' } });
    const done = card({ id: 'late', state: 'done', name: 'Read', input: { file_path: 'z.ts' } });
    expect(workingLine(user(now - 2_000), [done, running], now)).toContain('pnpm test');
    expect(workingLine(user(now - 2_000), [done, running], now)).toContain('2s');
  });
});

describe('results list', () => {
  jest.setTimeout(30_000);
  afterEach(async () => { await cleanup(); });

  it('skips archived, shell, and working chats, keeps a chat whose read throws off the list, and does not refetch while offline', async () => {
    const good = session('good', { title: 'Crop helper', lastEventAt: 30 });
    useApp.setState({
      conn: 'online', projects: [{ id: 'p', name: 'Crop', quick: false } as never],
      sessions: {
        good,
        arch: session('arch', { archived: true, lastEventAt: 40 }),
        sh: session('sh', { kind: 'shell', lastEventAt: 39 }),
        work: session('work', { status: 'working', lastEventAt: 38 }),
        bad: session('bad', { title: 'Unreadable', lastEventAt: 20 }),
      },
      attention: [], route: { name: 'results' },
    });
    const calls: string[] = [];
    const conn = {
      call: jest.fn(async (_method: string, params: { id: string }) => {
        calls.push(params.id);
        if (params.id === 'bad') throw new Error('down');
        return { messages: [{ id: 'm', sessionId: params.id, role: 'assistant', ts: 5, parts: [{ type: 'text', text: 'The crop is in.' }] }] };
      }),
    } as unknown as Connection;
    const view = await wrap(<ResultsScreen conn={conn} />);
    await waitFor(() => expect(screen.getByTestId('result-good')).toBeTruthy());
    expect(screen.queryByTestId('result-arch')).toBeNull();
    expect(screen.queryByTestId('result-sh')).toBeNull();
    expect(screen.queryByTestId('result-work')).toBeNull();
    expect(screen.queryByTestId('result-bad')).toBeNull();
    expect(screen.getByText('The crop is in.')).toBeTruthy();
    const n = calls.length;
    await act(async () => { useApp.setState({ conn: 'offline' }); });
    await view.rerender(<SafeAreaProvider initialMetrics={frame}><ResultsScreen conn={conn} /></SafeAreaProvider>);
    expect(calls.length).toBe(n);
    await fireEvent.press(screen.getByTestId('result-good'));
    expect(useApp.getState().route).toEqual({ name: 'result', id: 'good' });
  });
});
