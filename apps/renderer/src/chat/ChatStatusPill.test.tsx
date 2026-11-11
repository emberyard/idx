import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_PILL } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatStatusPill } from './ChatStatusPill';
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
  it('IDX-1183 (R2-02): a chat stopped at its account limit says Limit, never a green Done', () => {
    useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now() - 60_000, windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: Date.now() + 3_600_000 }] } } } as never);
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: { ...at('done'), profiles: [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })] } });
    const pill = screen.queryByTestId('chat-status-pill');
    expect(pill?.getAttribute('data-state')).toBe('limit');
    expect(pill).toHaveTextContent('Limit');
    useAccountMeta.setState({ usage: {} } as never);
  });
});
