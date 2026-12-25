import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import type { ChatResult, Profile, Project, Session } from '@idx/protocol/schemas';
import { setLiveConnection } from '../src/live';
import { NewChatScreen, previewStarting } from '../src/screens/NewChat';
import { Verdict } from '../src/chat/Verdict';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const project = { id: 'p', name: 'idx', path: '/x', kind: 'folder', createdAt: 1, lastOpenedAt: 9, pinned: false, archived: false } as unknown as Project;
const profile = { id: 'acct', provider: 'claude', label: 'Personal', metered: false } as unknown as Profile;

beforeEach(() => {
  useApp.setState({ projects: [project], profiles: [profile], sessions: {}, attention: [], snoozes: [], usage: null, conn: 'online', homeLoaded: true, compat: null });
});

describe('IDX-746 native gaps', () => {
  // Ticket 1904: a result is judged in its chat, on the verdict card (it was a screen of its own).
  it('shows the checks, what was not done and the one next step', async () => {
    const result: ChatResult = {
      sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Short.', finishedAt: 1, outcome: 'done',
      files: { count: 1, add: 3, del: 1, list: [{ path: 'src/a.ts', add: 3, del: 1 }], diff: true }, workedMs: 2000, steps: 1,
      detail: { happened: ['Fixed the crop.'], why: ['Faces were cut off.'], notDone: ['The OG image is unchanged.'], question: 'Change the OG image?', checks: [{ id: 'build', label: 'Build', ok: true }] },
    };
    const conn = { call: jest.fn(async () => result) } as unknown as Connection;
    await render(wrap(<Verdict id="s" conn={conn} result={result} />));
    expect(screen.getByTestId('verdict-notdone')).toHaveTextContent('The OG image is unchanged.', { exact: false });
    expect(screen.getByTestId('verdict-check-build')).toBeTruthy();
    expect(screen.getByTestId('verdict-asks')).toHaveTextContent('Change the OG image?', { exact: false });
    expect(screen.getByTestId('verdict-reply')).toBeTruthy();
  });

});

describe('IDX-1113 New chat', () => {
  // The chat being started lives outside the page, so each case begins with none.
  beforeEach(() => { previewStarting(null); });
  afterEach(() => { setLiveConnection(null); });
  const session = { id: 'n1', projectId: 'q', kind: 'claude', title: 'x', status: 'idle', archived: false, lastEventAt: 1, permissionMode: 'ask' } as unknown as Session;
  const feats = (f: string[]) => ({ source: 'hello', hostVersion: '0.1.90', protocol: { current: 1, min: 1 }, features: new Set(f), phoneMin: null, phoneLatest: null, verdict: 'ok' }) as never;
  const startWith = async (conn: Connection) => {
    // The app's one sender takes the first message and needs the connection the app holds.
    setLiveConnection(Object.assign(conn, { state: 'online' }) as never);
    await render(wrap(<NewChatScreen conn={conn} />));
    await act(async () => { fireEvent.changeText(screen.getByTestId('composer'), 'hello'); });
    await act(async () => { fireEvent.press(screen.getByTestId('send')); });
  };

  it('starts a chat with no project through session.quickStart', async () => {
    useApp.setState({ compat: feats(['quick.chat']) });
    const calls: string[] = [];
    const conn = { call: jest.fn(async (m: string) => { calls.push(m); return m === 'session.quickStart' ? { project: { id: 'q' }, session } : m === 'account.models' ? { models: [] } : { messageId: 'm' }; }) } as unknown as Connection;
    await startWith(conn);
    expect(calls).toContain('session.quickStart');
    expect(calls).toContain('session.send');
  });

  it('on a Mac without session.quickStart it makes a scratch folder and chats in it', async () => {
    useApp.setState({ compat: feats(['chat.core']) });
    const calls: Array<[string, unknown]> = [];
    const conn = { call: jest.fn(async (m: string, p: unknown) => { calls.push([m, p]); return m === 'project.createSandbox' ? { id: 'scratch' } : m === 'session.create' ? session : m === 'account.models' ? { models: [] } : { messageId: 'm' }; }) } as unknown as Connection;
    await startWith(conn);
    expect(calls.map(([m]) => m)).toEqual(expect.arrayContaining(['project.createSandbox', 'session.create', 'session.send']));
    expect(calls.find(([m]) => m === 'session.create')![1]).toMatchObject({ projectId: 'scratch' });
  });

  it('shows the Mac\'s own reason when the start fails, not the generic sentence', async () => {
    useApp.setState({ compat: feats(['quick.chat']) });
    const conn = { call: jest.fn(async (m: string) => { if (m === 'session.quickStart') throw new Error('This account is billed per token. Start it on the Mac the first time.'); return { models: [] }; }) } as unknown as Connection;
    await startWith(conn);
    expect(await screen.findByTestId('new-chat-error')).toHaveTextContent(/^This account is billed per token\. Start it on the Mac the first time\./);
  });

  it('the mode picker lists all four modes in the desktop words; Run without asking can be picked (after the confirmation on the phone)', async () => {
    const conn = { call: jest.fn(async () => ({ models: [] })) } as unknown as Connection;
    await render(wrap(<NewChatScreen conn={conn} />));
    // Ticket 2041: with words left from a failed start the rows are folded to one line, which opens them.
    const folded = screen.queryByTestId('new-chat-folded');
    if (folded) await act(async () => { fireEvent.press(folded); });
    await act(async () => { fireEvent.press(screen.getByTestId('mode-word')); });
    for (const id of ['ask', 'accept-edits', 'plan', 'bypass']) expect(screen.getByTestId(`mode-${id}`)).toBeTruthy();
    expect(screen.getByTestId('mode-bypass')).toHaveTextContent(/Run without asking/);
    expect(screen.getByTestId('mode-bypass').props.accessibilityState).toMatchObject({ disabled: false });
    await act(async () => { fireEvent.press(screen.getByTestId('mode-bypass')); });
    expect(screen.getByTestId('bypass-confirm')).toBeTruthy();
  });
});
