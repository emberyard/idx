import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_PILL } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatStatusPill } from './ChatStatusPill';

const at = (status: 'idle' | 'working' | 'needs_you' | 'error' | 'done') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
});

describe('IDX-1158: chat status pill', () => {
  it.each(['working', 'needs_you', 'error', 'done'] as const)('%s shows its own word', (status) => {
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: at(status) });
    const pill = screen.getByTestId('chat-status-pill');
    expect(pill).toHaveAttribute('data-state', status);
    expect(pill).toHaveTextContent(CHAT_PILL.label[status]);
  });
  it('an idle chat shows no pill', () => {
    renderWithIdx(<ChatStatusPill sessionId="s1" />, { client: createFakeHost({}), state: at('idle') });
    expect(screen.queryByTestId('chat-status-pill')).toBeNull();
  });
});
