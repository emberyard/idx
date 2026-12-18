import { describe, expect, it } from 'vitest';
import type { NoticePart } from './timeline';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NoticeRow } from './AgentActivity';

/** ticket 1803: a failed chat says it once. A notice that only repeats the failure card's reason is not drawn. */
const REASON = 'The CLI ended with exit code 1: could not resolve a dependency';
const part = (detail: string): NoticePart => ({ type: 'notice', kind: 'error', tone: 'error', title: 'The CLI stopped', detail } as NoticePart);

describe('ticket 1803: one failure, said once', () => {
  it('an error notice that echoes the stop reason of a failed chat is not drawn', () => {
    const { container } = renderWithIdx(<NoticeRow part={part(REASON)} id="n1" sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'error', lastError: REASON }) } } });
    expect(container.querySelector('[data-notice]')).toBeNull();
  });
  it('the same notice on a chat that is not failed stays', () => {
    const { container } = renderWithIdx(<NoticeRow part={part(REASON)} id="n1" sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } } });
    expect(container.querySelector('[data-notice]')).not.toBeNull();
  });
});
