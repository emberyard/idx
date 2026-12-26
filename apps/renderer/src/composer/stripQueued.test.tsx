import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

/** ticket 1727, 1944: a queued message changes nothing about the box itself. */

const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('later')] });
const base = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
};

describe('the message box with a message queued', () => {
  it('keeps its rounded top', () => {
    const { container } = renderWithIdx(<Composer />, { state: { ...base, messages: { s1: [queued] } } });
    expect(container.querySelector('.composer-surface')).not.toBeNull();
    expect(container.querySelector('.composer-surface[data-queue-lid]')).toBeNull();
  });
});
