import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { ChatResult, Profile, Project, Session } from '@idx/protocol/schemas';
import { NewChatScreen } from '../src/screens/NewChat';
import { ResultDetailScreen } from '../src/screens/ResultDetail';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const project = { id: 'p', name: 'idx', path: '/x', kind: 'folder', createdAt: 1, lastOpenedAt: 9, pinned: false, archived: false } as unknown as Project;
const profile = { id: 'acct', provider: 'claude', label: 'Personal', metered: false } as unknown as Profile;

beforeEach(() => {
  useApp.setState({ projects: [project], profiles: [profile], sessions: {}, attention: [], snoozes: [], usage: null, conn: 'online', homeLoaded: true, compat: null });
});

describe('IDX-746 native gaps', () => {
  it('a starter fills the box and does not start a chat', async () => {
    const conn = { call: jest.fn(async () => ({ models: [] })) } as unknown as Connection;
    await render(wrap(<NewChatScreen conn={conn} />));
    const starter = PHONE_REMOTE.v2.newChat.templatesList[0]!;
    await act(async () => { fireEvent.press(screen.getByTestId(`template-${starter.id}`)); });
    expect(screen.getByTestId('composer').props.value).toContain('checks');
    expect(conn.call).not.toHaveBeenCalledWith('session.create', expect.anything());
  });

  it('shows the result story and the one next step', async () => {
    const result: ChatResult = {
      sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Short.', finishedAt: 1, outcome: 'done',
      files: { count: 1, add: 3, del: 1, list: [{ path: 'src/a.ts', add: 3, del: 1 }], diff: true }, workedMs: 2000, steps: 1,
      detail: { happened: ['Fixed the crop.'], why: ['Faces were cut off.'], notDone: ['The OG image is unchanged.'], question: 'Change the OG image?', checks: [{ id: 'build', label: 'Build', ok: true }] },
    };
    const conn = { call: jest.fn(async () => result) } as unknown as Connection;
    useApp.setState({ sessions: { s: { id: 's', projectId: 'p', kind: 'claude', title: 'Hero', status: 'idle', archived: false, lastEventAt: 1 } as unknown as Session } });
    await render(wrap(<ResultDetailScreen conn={conn} id="s" />));
    expect(conn.call).toHaveBeenCalledWith('session.result', { id: 's', detail: true });
    expect(await screen.findByTestId('result-happened')).toHaveTextContent('Fixed the crop.');
    expect(screen.getByTestId('result-why')).toHaveTextContent('Faces were cut off.');
    expect(screen.getByTestId('result-notdone')).toHaveTextContent('The OG image is unchanged.');
    expect(screen.getByTestId('check-build')).toHaveTextContent(/Build/);
    expect(screen.getByTestId('result-reply')).toBeTruthy();
  });

});

describe('IDX-1113 New chat', () => {
  const session = { id: 'n1', projectId: 'q', kind: 'claude', title: 'x', status: 'idle', archived: false, lastEventAt: 1, permissionMode: 'ask' } as unknown as Session;
  const feats = (f: string[]) => ({ source: 'hello', hostVersion: '0.1.90', protocol: { current: 1, min: 1 }, features: new Set(f), phoneMin: null, phoneLatest: null, verdict: 'ok' }) as never;
  const startWith = async (conn: Connection) => {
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

  it('the mode picker lists all four modes in the desktop words; IDX-1335: Run without asking is dimmed and says it is changed on the Mac', async () => {
    const conn = { call: jest.fn(async () => ({ models: [] })) } as unknown as Connection;
    await render(wrap(<NewChatScreen conn={conn} />));
    await act(async () => { fireEvent.press(screen.getByTestId('mode-picker')); });
    for (const id of ['ask', 'accept-edits', 'plan', 'bypass']) expect(screen.getByTestId(`mode-${id}`)).toBeTruthy();
    expect(screen.getByTestId('mode-bypass')).toHaveTextContent(/Run without asking/);
    expect(screen.getByTestId('mode-bypass').props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { fireEvent.press(screen.getByTestId('mode-bypass')); });
    expect(screen.queryByTestId('bypass-confirm')).toBeNull();
  });
});
