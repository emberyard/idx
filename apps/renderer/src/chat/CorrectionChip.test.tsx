import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CORRECT_COURSE, composeBrief } from '@idx/protocol/config-correct-course';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CorrectionChip } from './CorrectionChip';

/** IDX-507: the delivery state shown on a sent correction. */
describe('IDX-507 correction chip', () => {
  const text = composeBrief('use pnpm');
  const session = makeSession({ id: 's1', kind: 'grok' });
  const msg = (id: string, role: 'user' | 'assistant') => makeMessage({ id, sessionId: 's1', role, parts: [] });

  it('says queued while held, seen once delivered, applied after the agent worked', () => {
    const queued = renderWithIdx(<CorrectionChip sessionId="s1" messageId="c1" text={text} queued seen={false} />, { state: { sessions: { s1: session }, messages: { s1: [msg('c1', 'user')] } } });
    expect(screen.getByText(CORRECT_COURSE.state.queued.label)).toBeInTheDocument();
    queued.unmount();
    const seen = renderWithIdx(<CorrectionChip sessionId="s1" messageId="c1" text={text} queued={false} seen />, { state: { sessions: { s1: session }, messages: { s1: [msg('c1', 'user')] } } });
    expect(screen.getByText(CORRECT_COURSE.state.seen.label)).toBeInTheDocument();
    seen.unmount();
    renderWithIdx(<CorrectionChip sessionId="s1" messageId="c1" text={text} queued={false} seen />, { state: { sessions: { s1: session }, messages: { s1: [msg('c1', 'user'), msg('a1', 'assistant')] } } });
    expect(screen.getByText(CORRECT_COURSE.state.applied.label)).toBeInTheDocument();
  });

  it('shows nothing for an ordinary message', () => {
    const { container } = renderWithIdx(<CorrectionChip sessionId="s1" messageId="c1" text="hello" queued seen={false} />, { state: { sessions: { s1: session }, messages: { s1: [msg('c1', 'user')] } } });
    expect(container.querySelector('[data-correction-state]')).toBeNull();
  });
});
