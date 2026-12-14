import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

/** ticket 1727: the strip above the box (project, where it runs, branch, context, limits) stays while a message is queued. */

const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('later')] });
const base = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
};

describe('strip above the message box', () => {
  it('shows while the chat works with nothing queued', () => {
    const { container } = renderWithIdx(<Composer />, { state: { ...base, messages: { s1: [] } } });
    expect(container.querySelector('[data-composer-strip]')).not.toBeNull();
  });

  it('still shows with a message queued, and the box keeps its rounded top', () => {
    const { container } = renderWithIdx(<Composer />, { state: { ...base, messages: { s1: [queued] } } });
    expect(container.querySelector('[data-composer-strip]')).not.toBeNull();
    expect(container.querySelector('.composer-surface[data-queue-lid]')).toBeNull();
  });
});
