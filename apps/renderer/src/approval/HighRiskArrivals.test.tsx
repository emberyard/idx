import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Composer } from '../composer/Composer';
import { makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport, useToasts } from '../ui/Toast';

const box = () => screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;

function world() {
  return {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1' }) },
    sessions: {
      s1: makeSession({ id: 's1', projectId: 'p1', title: 'Here', status: 'idle' }),
      s2: makeSession({ id: 's2', projectId: 'p1', title: 'Mobile app', status: 'working' }),
    },
  };
}

describe('UX-57 high-risk arrival while typing', () => {
  it('shows a notice, keeps focus and the typed text, and does not answer', async () => {
    const { user, store, client } = renderWithIdx(<><Composer /><ToastViewport /></>, { state: world() });
    await user.click(box());
    await user.type(box(), 'still typing');
    const perm = makePermission({ id: 'hi', sessionId: 's2', tool: 'Bash', input: { command: 'sudo rm -rf /' }, risk: { level: 'serious', reason: 'Deletes' } });
    act(() => store.setState((s) => ({ permissions: { ...s.permissions, s2: [perm] } })));
    expect(screen.getByText('Mobile app wants to run as administrator')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument(); // toast action stays the short word; the card says Review command
    expect(document.activeElement).toBe(box());
    expect(box()).toHaveValue('still typing');
    expect(client.calls.filter((c) => c.method === 'session.answerPermission')).toHaveLength(0);
    act(() => useToasts.setState({ items: [] }));
  });

  it('a low-risk arrival shows nothing', async () => {
    const { user, store, client } = renderWithIdx(<Composer />, { state: world() });
    await user.click(box());
    await user.type(box(), 'notes');
    const perm = makePermission({ id: 'lo', sessionId: 's2', tool: 'Bash', input: { command: 'ls' }, risk: { level: 'safe', reason: 'Reads' } });
    act(() => store.setState((s) => ({ permissions: { ...s.permissions, s2: [perm] } })));
    expect(useToasts.getState().items).toHaveLength(0);
    expect(box()).toHaveValue('notes');
    expect(client.calls.filter((c) => c.method === 'session.answerPermission')).toHaveLength(0);
  });
});
