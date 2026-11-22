import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_PILL } from '#config';
import { STATUS_RULE } from '@idx/tokens';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatStatusPill, pillState } from './ChatStatusPill';
import { useAccountMeta } from '../accounts/meta';

const at = (status: 'idle' | 'working' | 'needs_you' | 'error' | 'done') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
});

describe('IDX-1158 / IDX-1183: chat status pill (only when the chat needs you)', () => {
  it.each(['needs_you', 'error'] as const)('%s shows its own word', (status) => {
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: at(status) });
    const pill = screen.getByTestId('chat-status-pill');
    expect(pill).toHaveAttribute('data-state', status);
    expect(pill).toHaveTextContent(CHAT_PILL.label[status]);
  });
  it.each(['working', 'done', 'idle'] as const)('IDX-1183 (R2-02, RM-30): %s shows no pill (the live line and the transcript say it)', (status) => {
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: at(status) });
    expect(screen.queryByTestId('chat-status-pill')).toBeNull();
  });
  it('IDX-1183 (R2-02): a chat stopped at its account limit says Limit reached, never a green Done', () => {
    useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now() - 60_000, windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: Date.now() + 3_600_000 }] } } } as never);
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: { ...at('done'), profiles: [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })] } });
    const pill = screen.queryByTestId('chat-status-pill');
    expect(pill?.getAttribute('data-state')).toBe('limit');
    expect(pill).toHaveTextContent('Limit reached');
    useAccountMeta.setState({ usage: {} } as never);
  });
  it('IDX-1328: a chat whose error is the agent\'s own limit sentence says Limit reached in the amber waiting tone, never Failed in red', () => {
    const state = at('error');
    state.sessions.s1 = makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta)." });
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state });
    const pill = screen.getByTestId('chat-status-pill');
    expect(pill).toHaveAttribute('data-state', 'limit');
    expect(pill).toHaveTextContent('Limit reached');
    expect(pill).not.toHaveTextContent(CHAT_PILL.label.error);
    expect(pill.className).toContain(STATUS_RULE.waiting.className); // the amber "needs you" token
    expect(pill.className).not.toContain(STATUS_RULE.failed.className);
    expect(pillState('error', false, true)).toBe('limit');
    expect(pillState('error', false, false)).toBe('error'); // any other error is still Failed
  });
});
