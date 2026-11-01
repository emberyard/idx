import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { ChatResult, Profile, Project, Session } from '@idx/protocol/schemas';
import { NewChatScreen } from '../src/screens/NewChat';
import { ResultDetailScreen } from '../src/screens/ResultDetail';
import { InboxScreen } from '../src/screens/Inbox';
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
    expect(screen.getByTestId('first-message').props.value).toContain('checks');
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

  it('the inbox shows the usage glance when a CLI reported a number', async () => {
    useApp.setState({ usage: { enabled: true, accounts: [{ label: 'Claude', provider: 'claude', windows: [{ id: 'five_hour', percent: 42 }] }] } });
    await render(wrap(<InboxScreen />));
    expect(screen.getByTestId('usage-glance')).toHaveTextContent(/42%/);
    fireEvent.press(screen.getByTestId('usage-glance'));
    await waitFor(() => expect(useApp.getState().route.name).toBe('usage'));
  });
});
